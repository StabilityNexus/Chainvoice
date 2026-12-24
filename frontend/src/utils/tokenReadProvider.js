import { FetchRequest, isError, JsonRpcProvider } from "ethers";

/** Public RPC URLs by chain ID, so tokens can be read without a wallet. */
export const CHAIN_ID_TO_PUBLIC_RPC = {
  1: "https://ethereum-rpc.publicnode.com",
  61: "https://etc.etcdesktop.com",
  137: "https://polygon-bor-rpc.publicnode.com",
  56: "https://bsc-dataseed.binance.org",
  8453: "https://mainnet.base.org",
  11155111: "https://ethereum-sepolia-rpc.publicnode.com",
  63: "https://0xrpc.io/mordor",
  80002: "https://polygon-amoy.drpc.org",
  5115: "https://rpc.testnet.citrea.xyz",
};

/** Chain for token reads: the wallet's, else the invoice link's, else Ethereum. */
export function getTokenChainId(connectedChainId, linkChain) {
  if (connectedChainId) return Number(connectedChainId);
  const fromLink = Number(linkChain);
  return Number.isInteger(fromLink) && fromLink > 0 ? fromLink : 1;
}

/** Longest one token read may take, 429 retries included. */
export const TOKEN_READ_TIMEOUT_MS = 10000;

/** Tries per read on a 429: the first one plus two retries, like the relay client. */
const TOKEN_READ_MAX_ATTEMPTS = 3;

/** EIP-1474 "limit exceeded": a rate limit sent as a JSON-RPC error. */
const RPC_LIMIT_EXCEEDED = -32005;

/** A public RPC failed, was rate limited or did not answer in time. */
export class TokenRpcUnavailableError extends Error {
  constructor(chainId, cause) {
    super(`Token RPC for chain ${chainId} could not complete the read`, { cause });
    this.name = "TokenRpcUnavailableError";
  }
}

/** fetch for ethers that aborts the headers and the body at one shared deadline. */
function fetchUntil(deadline, chainId) {
  return async (req, signal) => {
    if (Date.now() >= deadline) {
      throw new TokenRpcUnavailableError(chainId, new Error("timed out"));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()));
    signal?.addListener(() => controller.abort());
    try {
      const resp = await fetch(req.url, {
        method: req.method,
        headers: Object.fromEntries(req),
        body: req.body ?? undefined,
        signal: controller.signal,
      });
      const body = new Uint8Array(await resp.arrayBuffer());
      const headers = {};
      resp.headers.forEach((value, key) => {
        headers[key] = value;
      });
      return { statusCode: resp.status, statusMessage: resp.statusText, headers, body };
    } catch (error) {
      throw new TokenRpcUnavailableError(chainId, error);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** ethers waits a numeric Retry-After as milliseconds before a 429 retry. */
function retryAfterMs(response) {
  const value = response.headers["retry-after"];
  return /^[1-9][0-9]*$/.test(value ?? "") ? Number(value) : 0;
}

/** Public RPC provider whose reads, ethers' 429 retries included, share one deadline. */
class TokenReadProvider extends JsonRpcProvider {
  #chainId;
  #timeoutMs;

  constructor(rpcUrl, chainId, timeoutMs) {
    const request = new FetchRequest(rpcUrl);
    request.timeout = timeoutMs;
    super(request, chainId, { staticNetwork: true });
    this.#chainId = chainId;
    this.#timeoutMs = timeoutMs;
  }

  _getConnection() {
    const request = super._getConnection();
    const deadline = Date.now() + this.#timeoutMs;
    request.setThrottleParams({ maxAttempts: TOKEN_READ_MAX_ATTEMPTS });
    request.retryFunc = async (_req, response) => Date.now() + retryAfterMs(response) < deadline;
    request.getUrlFunc = fetchUntil(deadline, this.#chainId);
    return request;
  }

  getRpcError(payload, response) {
    if (response?.error?.code === RPC_LIMIT_EXCEEDED) {
      return new TokenRpcUnavailableError(this.#chainId, new Error(response.error.message));
    }
    return super.getRpcError(payload, response);
  }
}

/** Read-only provider for a public RPC URL, with a time limit on every read. */
export function createTokenReadProvider(rpcUrl, chainId, timeoutMs = TOKEN_READ_TIMEOUT_MS) {
  return new TokenReadProvider(rpcUrl, Number(chainId), timeoutMs);
}

/** Read-only public RPC provider for a chain, never window.ethereum; null if none. */
export function getTokenReadProvider(chainId) {
  const id = Number(chainId);
  const rpcUrl = CHAIN_ID_TO_PUBLIC_RPC[id];
  return rpcUrl ? createTokenReadProvider(rpcUrl, id) : null;
}

/** Whether a failed token read was the RPC's fault rather than the token's. */
export function isTokenRpcFailure(error) {
  return (
    error instanceof TokenRpcUnavailableError ||
    isError(error, "TIMEOUT") ||
    isError(error, "SERVER_ERROR") ||
    (isError(error, "UNSUPPORTED_OPERATION") && error.operation === "bodyJson") ||
    (isError(error, "BAD_DATA") && error.shortMessage === "missing response for request")
  );
}

/** Page state for a failed token check: the RPC's fault or the token's. */
export function tokenRpcErrorState(error) {
  return isTokenRpcFailure(error) ? "rpc-unavailable" : "error";
}
