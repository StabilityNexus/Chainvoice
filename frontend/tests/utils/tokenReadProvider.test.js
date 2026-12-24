import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { createServer } from "node:http";
import { AbiCoder, Contract, JsonRpcProvider, makeError } from "ethers";
import { chainConfig } from "../../src/utils/chainConfig.js";
import { getLinkChainMismatch, verifyTokenContract } from "../../src/utils/paymentToken.js";
import {
  CHAIN_ID_TO_PUBLIC_RPC,
  createTokenReadProvider,
  getTokenChainId,
  getTokenReadProvider,
  TOKEN_READ_TIMEOUT_MS,
  tokenRpcErrorState,
  TokenRpcUnavailableError,
} from "../../src/utils/tokenReadProvider.js";

const TOKEN = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
const ERC20_READS = [
  "function symbol() view returns (string)",
  "function name() view returns (string)",
  "function decimals() view returns (uint8)",
];

describe("getTokenChainId", () => {
  test("reads on the connected wallet's chain, even when an invoice link names another", () => {
    expect(getTokenChainId(11155111, "8453")).toBe(11155111);
  });

  test("reads on the invoice link's chain before a wallet is connected", () => {
    expect(getTokenChainId(undefined, "8453")).toBe(8453);
  });

  test("reads a link chain the same way as the link chain check", () => {
    expect(getTokenChainId(undefined, "0x2105")).toBe(8453);
    for (const linkChain of ["8453abc", "8453.5"]) {
      expect(getTokenChainId(undefined, linkChain)).toBe(1);
      expect(getLinkChainMismatch(linkChain, 1)).toEqual({ chain: linkChain });
    }
  });

  test("falls back to Ethereum mainnet, like the token list, with no usable chain", () => {
    for (const linkChain of [undefined, null, "", "abc", "0", "-1"]) {
      expect(getTokenChainId(undefined, linkChain)).toBe(1);
    }
  });
});

describe("getTokenReadProvider", () => {
  test("reads the given chain through its public RPC, pinned to that chain", () => {
    const provider = getTokenReadProvider(11155111);

    expect(provider).toBeInstanceOf(JsonRpcProvider);
    expect(provider._getConnection().url).toBe(CHAIN_ID_TO_PUBLIC_RPC[11155111]);
    // Pinned when built (staticNetwork), so no eth_chainId call is made.
    expect(provider._network.chainId).toBe(11155111n);
    provider.destroy();
  });

  test("accepts a chain id given as a string", () => {
    const provider = getTokenReadProvider("137");

    expect(provider._getConnection().url).toBe(CHAIN_ID_TO_PUBLIC_RPC[137]);
    expect(provider._network.chainId).toBe(137n);
    provider.destroy();
  });

  test("returns null for a chain with no public RPC", () => {
    for (const chainId of [undefined, null, "", 0, -1, "abc", 1.5, 31337]) {
      expect(getTokenReadProvider(chainId)).toBeNull();
    }
  });

  test("has a public RPC for every chain the app is configured for", () => {
    for (const chain of chainConfig) {
      expect(CHAIN_ID_TO_PUBLIC_RPC[chain.id]).toMatch(/^https:\/\//);
    }
  });
});

describe("token read time limit", () => {
  const servers = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    }));
  });

  // A local RPC whose handler decides how, or whether, it answers.
  async function startRpc(handler) {
    const closed = [];
    const server = createServer((req, res) => {
      req.on("close", () => closed.push(Date.now()));
      handler(req, res);
    });
    servers.push(server);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { url: `http://127.0.0.1:${server.address().port}`, closed };
  }

  function readBody(req, answer) {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => answer([].concat(JSON.parse(body))));
  }

  function answerAll(res, calls, answer) {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(calls.map((call) => ({ jsonrpc: "2.0", id: call.id, ...answer(call) }))));
  }

  const abiString = (text) => AbiCoder.defaultAbiCoder().encode(["string"], [text]);
  const tokenAnswers = {
    "0x95d89b41": abiString("USDC"),
    "0x06fdde03": abiString("USD Coin"),
    "0x313ce567": "0x" + "6".padStart(64, "0"),
  };

  test("gives every public RPC read the time limit", () => {
    const provider = getTokenReadProvider(1);

    expect(TOKEN_READ_TIMEOUT_MS).toBeLessThanOrEqual(15000);
    expect(provider._getConnection().timeout).toBe(TOKEN_READ_TIMEOUT_MS);
    provider.destroy();
  });

  test("reads through a working RPC", async () => {
    const rpc = await startRpc((req, res) =>
      readBody(req, (calls) => answerAll(res, calls, () => ({ result: "0x1" })))
    );
    const provider = createTokenReadProvider(rpc.url, 1, 1000);

    await expect(provider.send("eth_chainId", [])).resolves.toBe("0x1");
    provider.destroy();
  });

  test("gives up on an RPC that never answers and closes the request", async () => {
    const rpc = await startRpc(() => {});
    const provider = createTokenReadProvider(rpc.url, 1, 150);
    const started = Date.now();

    const error = await provider.send("eth_chainId", []).catch((e) => e);
    expect(tokenRpcErrorState(error)).toBe("rpc-unavailable");
    expect(Date.now() - started).toBeLessThan(2000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rpc.closed).toHaveLength(1);
    provider.destroy();
  });

  test("gives up on an RPC that stops in the middle of its answer", async () => {
    const rpc = await startRpc((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write('{"jsonrpc":"2.0",');
    });
    const provider = createTokenReadProvider(rpc.url, 1, 150);

    const error = await provider.send("eth_chainId", []).catch((e) => e);
    expect(tokenRpcErrorState(error)).toBe("rpc-unavailable");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rpc.closed).toHaveLength(1);
    provider.destroy();
  });

  test("retries a rate limited answer like the relay client does", async () => {
    let requests = 0;
    const rpc = await startRpc((req, res) => {
      requests += 1;
      if (requests === 1) {
        res.writeHead(429);
        res.end();
        return;
      }
      readBody(req, (calls) => answerAll(res, calls, () => ({ result: "0x1" })));
    });
    const provider = createTokenReadProvider(rpc.url, 1, 1000);

    await expect(provider.send("eth_chainId", [])).resolves.toBe("0x1");
    expect(requests).toBe(2);
    provider.destroy();
  });

  test("stops retrying a rate limited RPC after two retries", async () => {
    let requests = 0;
    const rpc = await startRpc((req, res) => {
      requests += 1;
      res.writeHead(429);
      res.end();
    });
    const provider = createTokenReadProvider(rpc.url, 1, 5000);

    const error = await provider.send("eth_chainId", []).catch((e) => e);
    expect(tokenRpcErrorState(error)).toBe("rpc-unavailable");
    expect(requests).toBe(3);
    provider.destroy();
  });

  test("sends no retry once a backoff has passed the time limit", async () => {
    const random = jest.spyOn(Math, "random").mockReturnValue(0.99);
    let requests = 0;
    const rpc = await startRpc((req, res) => {
      requests += 1;
      res.writeHead(429);
      res.end();
    });
    const provider = createTokenReadProvider(rpc.url, 1, 150);

    try {
      const error = await provider.send("eth_chainId", []).catch((e) => e);
      expect(tokenRpcErrorState(error)).toBe("rpc-unavailable");
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(requests).toBe(2);
    } finally {
      random.mockRestore();
      provider.destroy();
    }
  });

  test("gives up at once when a Retry-After would pass the time limit", async () => {
    let requests = 0;
    const rpc = await startRpc((req, res) => {
      requests += 1;
      res.writeHead(429, { "retry-after": "30000" });
      res.end();
    });
    const provider = createTokenReadProvider(rpc.url, 1, 2000);
    const started = Date.now();

    const error = await provider.send("eth_chainId", []).catch((e) => e);
    expect(tokenRpcErrorState(error)).toBe("rpc-unavailable");
    expect(Date.now() - started).toBeLessThan(1000);
    expect(requests).toBe(1);
    provider.destroy();
  });

  test("calls a failed token read an RPC problem", async () => {
    const rpc = await startRpc((req, res) =>
      readBody(req, (calls) => {
        if (calls.some((call) => call.method === "eth_call")) {
          res.writeHead(503);
          res.end("Service Unavailable");
          return;
        }
        answerAll(res, calls, () => ({ result: "0x1" }));
      })
    );
    const provider = createTokenReadProvider(rpc.url, 1, 1000);
    const token = new Contract(TOKEN, ERC20_READS, provider);

    const error = await token.decimals().catch((e) => e);
    expect(tokenRpcErrorState(error)).toBe("rpc-unavailable");
    provider.destroy();
  });

  test("calls a JSON-RPC rate limit an RPC problem only for the read it hit", async () => {
    const rpc = await startRpc((req, res) =>
      readBody(req, (calls) =>
        answerAll(res, calls, ({ params }) =>
          params?.[0]?.data === "0x95d89b41"
            ? { error: { code: -32005, message: "limit exceeded" } }
            : { result: tokenAnswers[params?.[0]?.data] }
        )
      )
    );
    const provider = createTokenReadProvider(rpc.url, 1, 1000);
    const token = new Contract(TOKEN, ERC20_READS, provider);

    const [symbol, decimals] = await Promise.allSettled([token.symbol(), token.decimals()]);
    expect(symbol.status).toBe("rejected");
    expect(tokenRpcErrorState(symbol.reason)).toBe("rpc-unavailable");
    expect(decimals).toEqual({ status: "fulfilled", value: 6n });
    provider.destroy();
  });

  test("still verifies a token when only its optional name is rate limited", async () => {
    const rpc = await startRpc((req, res) =>
      readBody(req, (calls) =>
        answerAll(res, calls, ({ params }) =>
          params?.[0]?.data === "0x06fdde03"
            ? { error: { code: -32005, message: "limit exceeded" } }
            : { result: tokenAnswers[params?.[0]?.data] }
        )
      )
    );
    const provider = createTokenReadProvider(rpc.url, 1, 1000);
    const token = await verifyTokenContract({
      contract: new Contract(TOKEN, ERC20_READS, provider),
      address: TOKEN,
      setVerifiedToken: () => {},
      setTokenVerificationState: () => {},
    });

    expect(token).toMatchObject({ symbol: "USDC", name: "Unknown Token", decimals: 6 });
    provider.destroy();
  });

  test("calls a non-JSON answer from the RPC an RPC problem", async () => {
    const rpc = await startRpc((req, res) => {
      res.setHeader("content-type", "text/html");
      res.end("<html>Checking your browser</html>");
    });
    const provider = createTokenReadProvider(rpc.url, 1, 1000);

    const error = await provider.send("eth_chainId", []).catch((e) => e);
    expect(tokenRpcErrorState(error)).toBe("rpc-unavailable");
    provider.destroy();
  });

  test("calls an answer with no result for the read an RPC problem", async () => {
    const rpc = await startRpc((req, res) =>
      readBody(req, () => {
        res.setHeader("content-type", "application/json");
        res.end("[]");
      })
    );
    const provider = createTokenReadProvider(rpc.url, 1, 1000);

    const error = await provider.send("eth_chainId", []).catch((e) => e);
    expect(tokenRpcErrorState(error)).toBe("rpc-unavailable");
    provider.destroy();
  });

  test("still calls a token that returns no data a token problem", async () => {
    const rpc = await startRpc((req, res) =>
      readBody(req, (calls) => answerAll(res, calls, () => ({ result: "0x" })))
    );
    const provider = createTokenReadProvider(rpc.url, 1, 1000);
    const token = new Contract(TOKEN, ERC20_READS, provider);

    const error = await token.decimals().catch((e) => e);
    expect(tokenRpcErrorState(error)).toBe("error");
    provider.destroy();
  });

  test("still calls a token that reverts a token problem", async () => {
    const rpc = await startRpc((req, res) =>
      readBody(req, (calls) =>
        answerAll(res, calls, () => ({
          error: { code: 3, message: "execution reverted", data: "0x" },
        }))
      )
    );
    const provider = createTokenReadProvider(rpc.url, 1, 1000);
    const token = new Contract(TOKEN, ERC20_READS, provider);

    const error = await token.decimals().catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(tokenRpcErrorState(error)).toBe("error");
    provider.destroy();
  });
});

describe("tokenRpcErrorState", () => {
  test("names the RPC problem so the pages do not blame the token", () => {
    expect(tokenRpcErrorState(new TokenRpcUnavailableError(1))).toBe("rpc-unavailable");
    expect(tokenRpcErrorState(makeError("timeout", "TIMEOUT"))).toBe("rpc-unavailable");
    expect(tokenRpcErrorState(makeError("server", "SERVER_ERROR"))).toBe("rpc-unavailable");
    expect(tokenRpcErrorState(new Error("could not decode result data"))).toBe("error");
  });
});
