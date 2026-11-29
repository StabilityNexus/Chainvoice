
// pages/CreateInvoicesBatch.jsx - Clean & Professional

import { useEffect, useRef, useState } from "react";
import { Input } from "../components/ui/input";
import { Button } from "../components/ui/button";
import {
  BrowserProvider,
  Contract,
  ethers,
  formatUnits,
  JsonRpcProvider,
} from "ethers";
import { useAccount, useWalletClient } from "wagmi";
import { usePaymentToken } from "../hooks/usePaymentToken.js";
import {
  resolveTokenDecimals as resolvePaymentTokenDecimals,
  validateTokenDecimals,
  verifyTokenContract,
} from "../utils/paymentToken.js";
import { ChainvoiceABI } from "../contractsABI/ChainvoiceABI";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import {
  CalendarIcon,
  CheckCircle2,
  Coins,
  Loader2,
  PlusIcon,
  XCircle,
  X,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Receipt,
  AlertCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { Label } from "@/components/ui/label";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { storeInvoice } from "../services/invoiceStorage/invoiceDB.js";
import { useTranslation } from "@/hooks/useTranslation";
import { getBatchCreateErrorKey } from "@/utils/batchCreateError";
import { computeInvoiceHash } from "../services/relay/invoiceHashUtils.js";
import { sendEncryptedInvoice } from "../services/relay/relayInvoiceMessaging.js";
import { fetchPublicKeyFromChain } from "../services/relay/relayKeyManager.js";

import TokenIntegrationRequest from "@/components/TokenIntegrationRequest";
import { ERC20_ABI } from "@/contractsABI/ERC20_ABI";
import WalletConnectionAlert from "../components/WalletConnectionAlert";
import TokenPicker, { ToggleSwitch } from "@/components/TokenPicker";
import CustomTokenDetails from "@/components/CustomTokenDetails";
import { getMaxInvoicesPerBatch } from "@/utils/batchLimits";
import { AmountTypeToggle } from "../components/AmountTypeToggle";
import CountryPicker from "@/components/CountryPicker";
import {
  getLineAmountDetails,
  getSafeLineAmountDisplay,
  INVOICE_DECIMALS,
  formatInvoiceAmountDisplay,
  calculateBatchTotalWei,
} from "@/utils/invoiceCalculations";
import {
  getClientAddressError,
  validateBatchInvoiceData,
} from "@/utils/invoiceValidation";
import { toInvoiceUserDetails } from "@/utils/userProfile";
import { useUserProfile } from "@/hooks/useUserProfile";
import OnboardingProfileDialog from "@/components/OnboardingProfileDialog";
import SenderSummary from "@/components/SenderSummary";
import {
  CARD,
  PAGE_CONTAINER,
  PAGE_HEADER,
  SECTION_GAP,
} from "@/utils/layout";
import ProductAutocompleteInput from "@/components/ProductAutocompleteInput";
import { useProductCatalog } from "@/hooks/useProductCatalog";
import {
  applyProductToInvoiceItem,
  createEmptyInvoiceItem,
} from "@/utils/productCatalogInvoiceHelpers";

/** Public RPC URLs by chain ID for token verification when visitor has no wallet. */
const CHAIN_ID_TO_PUBLIC_RPC = {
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

function CreateInvoicesBatch() {
  const { data: walletClient } = useWalletClient();
  const { isConnected, chainId } = useAccount();
  const account = useAccount();

  const [dueDate, setDueDate] = useState(new Date());
  const [issueDate] = useState(new Date());
  const [loading, setLoading] = useState(false);

  const navigate = useNavigate();
  const { t } = useTranslation("batchInvoice");

  const itemRefs = useRef({});

  // Token selection state
  const {
    nativeToken,
    selectedToken,
    setSelectedToken,
    customTokenAddress,
    setCustomTokenAddress,
    useCustomToken,
    setUseCustomToken,
    tokenVerificationState,
    setTokenVerificationState,
    verifiedToken,
    setVerifiedToken,
    beginTokenRequest,
  } = usePaymentToken(chainId || 1);

  const [showWalletAlert, setShowWalletAlert] = useState(!isConnected);
  const [clientAddressErrors, setClientAddressErrors] = useState({});
  const [rowTotalErrors, setRowTotalErrors] = useState({});
  const [rowItemErrors, setRowItemErrors] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});

  // UI state for collapsible invoices
  const [expandedInvoice, setExpandedInvoice] = useState(0);

  // Batch invoice data
  const [invoiceRows, setInvoiceRows] = useState([
    {
      clientAddress: "",
      clientFname: "",
      clientLname: "",
      clientEmail: "",
      clientCountry: "",
      clientCity: "",
      clientPostalcode: "",
      itemData: [createEmptyInvoiceItem()],
      totalAmountDue: 0,
    },
  ]);

  // Sender details are shared across all invoices and live in Settings now.
  const {
    profile,
    isComplete: hasProfile,
    loading: profileLoading,
  } = useUserProfile();

  const [showProfilePrompt, setShowProfilePrompt] = useState(false);

  const { catalogMetadata } = useProductCatalog();

  // Calculate totals for each invoice using BigInt arithmetic.
  useEffect(() => {
    setInvoiceRows((prev) =>
      prev.map((row) => {
        const total = row.itemData.reduce((sum, item) => {
          const { valid, amountWei } = getLineAmountDetails(item);

          if (!valid) return sum;

          const adjusted = amountWei < 0n ? 0n : amountWei;

          return sum + adjusted;
        }, 0n);

        return {
          ...row,
          totalAmountDue: formatUnits(total, INVOICE_DECIMALS),
        };
      })
    );

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceRows.map((r) => JSON.stringify(r.itemData)).join(",")]);

  useEffect(() => {
    setShowWalletAlert(!isConnected);
  }, [isConnected]);

  const resolveTokenDecimals = async (tokenAddress, fallbackDecimals) => {
    return resolvePaymentTokenDecimals(
      tokenAddress,
      fallbackDecimals,
      nativeToken,
      async () => {
        try {
          let provider;
          const rpcUrl = chainId && CHAIN_ID_TO_PUBLIC_RPC[Number(chainId)];

          if (rpcUrl) {
            provider = new JsonRpcProvider(rpcUrl);
          } else if (
            typeof window !== "undefined" &&
            window.ethereum
          ) {
            provider = new BrowserProvider(window.ethereum);
          } else {
            return null;
          }

          const contract = new ethers.Contract(
            tokenAddress,
            ERC20_ABI,
            provider
          );

          const decimals = await contract.decimals();

          return validateTokenDecimals(decimals);
        } catch (error) {
          console.warn("Failed to resolve token decimals:", error);
          return null;
        }
      }
    );
  };

  // Invoice management
  const addInvoiceRow = () => {
    if (invoiceRows.length >= getMaxInvoicesPerBatch(chainId)) return;

    const newIndex = invoiceRows.length;

    setInvoiceRows((prev) => [
      ...prev,
      {
        clientAddress: "",
        clientFname: "",
        clientLname: "",
        clientEmail: "",
        clientCountry: "",
        clientCity: "",
        clientPostalcode: "",
        itemData: [createEmptyInvoiceItem()],
        totalAmountDue: 0,
      },
    ]);

    setExpandedInvoice(newIndex);
  };

  const removeInvoiceRow = (index) => {
    if (invoiceRows.length > 1) {
      setInvoiceRows((prev) => prev.filter((_, i) => i !== index));

      const reindexSimpleErrors = (prev) => {
        const next = {};

        Object.entries(prev).forEach(([key, value]) => {
          const numericKey = Number(key);

          if (numericKey < index) next[numericKey] = value;
          if (numericKey > index) next[numericKey - 1] = value;
        });

        return next;
      };

      const reindexItemErrors = (prev) => {
        const next = {};

        Object.entries(prev).forEach(([key, value]) => {
          const [rowStr, itemStr] = key.split("_");
          const rowIndex = Number(rowStr);

          if (rowIndex < index) next[key] = value;
          if (rowIndex > index) {
            next[`${rowIndex - 1}_${itemStr}`] = value;
          }
        });

        return next;
      };

      const reindexFieldErrors = (prev) => {
        const next = {};

        Object.entries(prev).forEach(([key, value]) => {
          if (!key.includes("_")) {
            next[key] = value;
          } else {
            const [rowStr, fieldStr] = key.split("_");
            const rowIndex = Number(rowStr);

            if (rowIndex < index) next[key] = value;
            if (rowIndex > index) {
              next[`${rowIndex - 1}_${fieldStr}`] = value;
            }
          }
        });

        return next;
      };

      setClientAddressErrors(reindexSimpleErrors);
      setRowTotalErrors(reindexSimpleErrors);
      setFieldErrors(reindexFieldErrors);
      setRowItemErrors(reindexItemErrors);

      if (expandedInvoice === index) {
        setExpandedInvoice(0);
      }
    }
  };

  const updateInvoiceRow = (rowIndex, field, value) => {
    setInvoiceRows((prev) =>
      prev.map((row, i) =>
        i === rowIndex ? { ...row, [field]: value } : row
      )
    );
  };

  // Item management
  const handleItemData = (e, rowIndex, itemIndex) => {
    const { name, value } = e.target;

    if (
      ["qty", "unitPrice", "discount", "tax"].includes(name) &&
      value !== ""
    ) {
      if (/[^0-9.]/.test(value)) return;

      const parts = value.split(".");
      if (parts.length > 2) return;

      const numValue = parseFloat(value);

      if (
        (
          name === "discount" &&
          invoiceRows[rowIndex]?.itemData[itemIndex]?.discountType ===
          "percentage" &&
          (numValue < 0 || numValue > 100)
        ) ||
        (
          name === "tax" &&
          invoiceRows[rowIndex]?.itemData[itemIndex]?.taxType ===
          "percentage" &&
          (numValue < 0 || numValue > 100)
        )
      ) {
        return;
      }
    }

    setInvoiceRows((prevRows) =>
      prevRows.map((row, rIndex) => {
        if (rIndex !== rowIndex) return row;

        const updatedItemData = row.itemData.map((item, iIndex) => {
          if (iIndex !== itemIndex) return item;

          const updatedItem = { ...item, [name]: value };

          if (
            name === "qty" ||
            name === "unitPrice" ||
            name === "discount" ||
            name === "tax"
          ) {
            const { valid } = getLineAmountDetails(updatedItem);

            updatedItem.amount = valid
              ? getSafeLineAmountDisplay(updatedItem)
              : "";
          }

          return updatedItem;
        });

        return { ...row, itemData: updatedItemData };
      })
    );

    if (rowItemErrors[`${rowIndex}_${itemIndex}`]?.[name]) {
      setRowItemErrors((prev) => {
        const next = { ...prev };
        const itemErr = { ...next[`${rowIndex}_${itemIndex}`] };

        delete itemErr[name];

        if (Object.keys(itemErr).length === 0) {
          delete next[`${rowIndex}_${itemIndex}`];
        } else {
          next[`${rowIndex}_${itemIndex}`] = itemErr;
        }

        return next;
      });
    }
  };

  const addItem = (rowIndex) => {
    setInvoiceRows((prev) =>
      prev.map((row, i) => {
        if (i !== rowIndex) return row;

        return {
          ...row,
          itemData: [
            ...row.itemData,
            createEmptyInvoiceItem(),
          ],
        };
      })
    );
  };

  const handleProductSelect = (product, rowIndex, itemIndex) => {
    setInvoiceRows((prevRows) =>
      prevRows.map((row, rIndex) => {
        if (rIndex !== rowIndex) return row;

        const updatedItemData = row.itemData.map((item, iIndex) => {
          if (iIndex !== itemIndex) return item;

          return applyProductToInvoiceItem(item, product);
        });

        if (itemIndex === row.itemData.length - 1) {
          updatedItemData.push(createEmptyInvoiceItem());
        }

        return { ...row, itemData: updatedItemData };
      })
    );

    setTimeout(() => {
      const nextInput = itemRefs.current[`${rowIndex}-${itemIndex + 1}`];
      nextInput?.focus();
    }, 50);
  };

  // Token verification
  const verifyToken = async (address) => {
    const isCurrent = beginTokenRequest();

    if (
      address.toLowerCase() === ethers.ZeroAddress &&
      nativeToken
    ) {
      setSelectedToken(nativeToken);
      setUseCustomToken(false);
      setVerifiedToken(null);
      setTokenVerificationState("idle");
      return;
    }

    setVerifiedToken(null);
    setTokenVerificationState("verifying");

    try {
      if (
        typeof window === "undefined" ||
        !window.ethereum
      ) {
        throw new Error("No Ethereum provider found");
      }

      const provider = new BrowserProvider(window.ethereum);

      const contract = new ethers.Contract(
        address,
        ERC20_ABI,
        provider
      );

      const token = await verifyTokenContract({
        contract,
        address,
        isCurrent,
        setVerifiedToken,
        setTokenVerificationState,
      });

      if (!token || !isCurrent()) return;

      toast.success(
        `Token verified: ${token.name} (${token.symbol})`
      );
    } catch (error) {
      if (!isCurrent()) return;

      console.error("Verification failed:", error);

      setVerifiedToken(null);
      setTokenVerificationState("error");

      toast.error(
        error?.message === "No Ethereum provider found"
          ? "No Ethereum provider found"
          : "Token verification failed. Please check the address."
      );
    }
  };

  const handleInvoiceChange = (rowIndex, field, value) => {
    setInvoiceRows((prev) =>
      prev.map((row, i) =>
        i === rowIndex ? { ...row, [field]: value } : row
      )
    );

    if (field === "clientAddress") {
      if (clientAddressErrors[rowIndex]) {
        setClientAddressErrors((prev) => {
          const next = { ...prev };
          delete next[rowIndex];

          return next;
        });
      }
    } else if (fieldErrors[`${rowIndex}_${field}`]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[`${rowIndex}_${field}`];

        return next;
      });
    }
  };

  const validateClientAddress = (rowIndex, value, options = {}) => {
    const error = getClientAddressError(value, {
      ...options,
      ownerAddress: account.address,
    });

    setClientAddressErrors((prev) => {
      if (!error && !prev[rowIndex]) return prev;

      const next = { ...prev };

      if (error) {
        next[rowIndex] = error;
      } else {
        delete next[rowIndex];
      }

      return next;
    });

    return !error;
  };

  const validateInvoicesBeforeSubmit = (rows, paymentToken) => {
    const validation = validateBatchInvoiceData({
      rows,
      paymentToken,
      ownerAddress: account.address,
      userInfo: profile,
    });

    if (!validation.isValid) {
      setClientAddressErrors(validation.addressErrors || {});
      setRowTotalErrors(validation.totalErrors || {});
      setRowItemErrors(validation.itemErrors || {});
      setFieldErrors(validation.fieldErrors || {});

      toast.error(
        validation.errorMessage || "Please fix the required fields"
      );

      return null;
    }

    setClientAddressErrors({});
    setRowTotalErrors({});
    setRowItemErrors({});
    setFieldErrors({});

    return { validInvoices: validation.validInvoices };
  };

  // Create batch invoices
  const createInvoicesRequest = async () => {
    if (!isConnected || !walletClient) {
      toast.error("Please connect your wallet to continue");
      return;
    }

    try {
      setLoading(true);
      toast("Starting batch invoice creation...");

      if (
        useCustomToken &&
        (!verifiedToken || tokenVerificationState !== "success")
      ) {
        toast.error("Verify the custom token before creating invoices");
        return;
      }

      const provider = new BrowserProvider(walletClient);
      const signer = await provider.getSigner();

      const paymentToken = useCustomToken
        ? verifiedToken
        : selectedToken;

      if (!paymentToken) {
        toast.error("Please select a payment token");
        return;
      }

      let tokenDecimals;

      try {
        tokenDecimals = validateTokenDecimals(paymentToken.decimals);
      } catch {
        toast.error("Selected token has invalid decimals");
        return;
      }

      const validationResult = validateInvoicesBeforeSubmit(
        invoiceRows,
        paymentToken
      );

      if (!validationResult) {
        return;
      }

      const { validInvoices } = validationResult;

      // Prepare batch arrays
      const tos = [];
      const amounts = [];
      const invoiceDataHashes = [];

      toast(`Processing ${validInvoices.length} invoices...`);

      const invoicePayloads = [];
      const batchId = `batch_${Date.now()}`;

      // Process each invoice
      for (const [index, row] of validInvoices.entries()) {
        toast(
          `Preparing invoice ${index + 1} of ${validInvoices.length}...`
        );

        const invoicePayload = {
          amountDue: row.totalAmountDue.toString(),
          dueDate,
          issueDate,
          paymentToken: {
            address: paymentToken.address,
            symbol: paymentToken.symbol,
            decimals: tokenDecimals,
          },
          user: toInvoiceUserDetails(profile, account?.address),
          client: {
            address: row.clientAddress,
            fname: row.clientFname,
            lname: row.clientLname,
            email: row.clientEmail,
            country: row.clientCountry,
            city: row.clientCity,
            postalcode: row.clientPostalcode,
          },
          items: row.itemData.map((item) => ({
            ...item,
            amount: getSafeLineAmountDisplay(item),
          })),
          batchInfo: {
            batchId,
            batchSize: validInvoices.length,
            index,
            batchType: "user_created",
          },
        };

        invoicePayloads.push(invoicePayload);

        // Only the commitment goes on-chain; the payload is delivered
        // encrypted over the relay once the batch is confirmed.
        const invoiceDataHash = computeInvoiceHash(invoicePayload);

        invoiceDataHashes.push(invoiceDataHash);
        tos.push(row.clientAddress);

        let amountForContract;

        try {
          amountForContract = ethers.parseUnits(
            row.totalAmountDue.toString(),
            tokenDecimals
          );
        } catch {
          toast.error(
            `Invoice #${index + 1} total exceeds ${tokenDecimals} decimals for ${paymentToken.symbol || "selected token"
            }`
          );

          return;
        }

        amounts.push(amountForContract);
      }

      toast.success("All invoices prepared successfully!");
      toast("Submitting batch transaction to blockchain...");

      // Send to contract
      const contractAddress =
        import.meta.env[`VITE_CONTRACT_ADDRESS_${chainId}`];

      if (!contractAddress) {
        throw new Error("Unsupported network");
      }

      const contract = new Contract(
        contractAddress,
        ChainvoiceABI,
        signer
      );

      const tx = await contract.createInvoicesBatch(
        tos,
        amounts,
        paymentToken.address,
        invoiceDataHashes
      );

      toast("Transaction submitted! Waiting for confirmation...");

      const receipt = await tx.wait();

      const iface = new ethers.Interface(ChainvoiceABI);

      // Keep the recipient alongside each id. Payloads are paired with events
      // by position, and position is only meaningful if the recipient matches.
      const created = [];

      for (const log of receipt.logs) {
        try {
          const parsed = iface.parseLog(log);

          if (parsed?.name === "InvoiceCreated") {
            created.push({
              id: parsed.args[0].toString(),
              to: parsed.args[2].toLowerCase(),
            });
          }
        } catch {
          // Ignore logs that do not match the invoice event.
        }
      }

      const invoiceIds = created.map((c) => c.id);

      if (invoiceIds.length !== invoicePayloads.length) {
        console.warn(
          `Expected ${invoicePayloads.length} InvoiceCreated events, got ${invoiceIds.length}`
        );
      }

      // Deliver in bounded groups.
      const DELIVERY_CONCURRENCY = 5;

      let undelivered = 0;
      let unmatched = 0;

      const deliverOne = async (eventIndex) => {
        const {
          id: invoiceId,
          to: eventTo,
        } = created[eventIndex];

        const payload = invoicePayloads[eventIndex];

        if (!payload) {
          console.error(
            `Invoice ${invoiceId}: no local payload for this event; details not captured`
          );

          unmatched++;
          return;
        }

        const payloadTo = payload.client.address.toLowerCase();

        if (eventTo !== payloadTo) {
          console.error(
            `Invoice ${invoiceId}: event recipient ${eventTo} does not match payload recipient ${payloadTo}; skipping relay delivery`
          );

          undelivered++;

          try {
            await storeInvoice({
              invoiceId,
              chainId: account.chainId,
              from: account.address.toLowerCase(),
              to: payloadTo,
              isPaid: false,
              isCancelled: false,
              relayDelivered: false,
              invoiceDataHash: invoiceDataHashes[eventIndex],
              data: payload,
            });
          } catch (err) {
            console.error(
              `Failed to store invoice ${invoiceId} locally:`,
              err
            );
          }

          return;
        }

        // Delivery is best-effort and per-recipient.
        let relayDelivered = false;

        try {
          const receiverPublicKey = await fetchPublicKeyFromChain(
            contract,
            payload.client.address
          );

          if (receiverPublicKey) {
            await sendEncryptedInvoice({
              invoiceData: payload,
              receiverPublicKey,
              receiverAddress: payload.client.address,
              senderAddress: account.address,
              chainId: account.chainId,
              invoiceId,
            });

            relayDelivered = true;
          }
        } catch (relayErr) {
          console.warn(
            `Relay delivery for invoice ${invoiceId} failed (non-critical):`,
            relayErr
          );
        }

        if (!relayDelivered) {
          undelivered++;
        }

        try {
          await storeInvoice({
            invoiceId,
            chainId: account.chainId,
            from: account.address.toLowerCase(),
            to: payloadTo,
            isPaid: false,
            isCancelled: false,
            relayDelivered,
            invoiceDataHash: invoiceDataHashes[eventIndex],
            data: payload,
          });
        } catch (err) {
          console.error(
            `Failed to store invoice ${invoiceId} locally:`,
            err
          );
        }
      };

      for (
        let i = 0;
        i < created.length;
        i += DELIVERY_CONCURRENCY
      ) {
        const group = [];

        for (
          let j = i;
          j < Math.min(i + DELIVERY_CONCURRENCY, created.length);
          j++
        ) {
          group.push(deliverOne(j));
        }

        await Promise.all(group);
      }

      if (undelivered > 0) {
        toast(
          `${undelivered} of ${invoiceIds.length} invoices could not be delivered to the client yet. Resend them from Sent Invoices.`,
          { icon: "⚠️" }
        );
      }

      if (unmatched > 0) {
        toast.error(
          `${unmatched} of ${invoiceIds.length} invoices were created on-chain but their details could not be matched locally. Those invoices are payable but their details are lost — please re-create them.`,
          { duration: 12000 }
        );
      }

      toast.success(
        t("createdToast", { count: validInvoices.length })
      );

      setTimeout(() => navigate("/dashboard/sent"), 3000);
    } catch (err) {
      console.error("Batch creation failed:", err);

      const errorKey = getBatchCreateErrorKey(err);

      if (errorKey === "cancelled") {
        toast(t("errors.cancelled"), { icon: "✋" });
      } else {
        toast.error(t(`errors.${errorKey}`));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    // Wait until the saved profile has been loaded.
    if (profileLoading) return;

    // Sender details are required before submitting invoices.
    if (!hasProfile) {
      setShowProfilePrompt(true);
      toast.error("Add your information before sending invoices");
      return;
    }

    // Rows added on another chain can exceed this chain's limit after a switch.
    const maxInvoices = getMaxInvoicesPerBatch(chainId);

    if (invoiceRows.length > maxInvoices) {
      toast.error(
        `This network fits at most ${maxInvoices} invoices per batch. Remove ${invoiceRows.length - maxInvoices
        } and send them in another batch.`
      );

      return;
    }

    await createInvoicesRequest();
  };

  // Calculate the batch total without floating-point arithmetic.
  const totalBatchAmountWei = calculateBatchTotalWei(
    invoiceRows.map((row) => row.totalAmountDue || "0")
  );

  const totalBatchAmount = formatUnits(
    totalBatchAmountWei,
    INVOICE_DECIMALS
  );

  const validInvoices = invoiceRows.filter(
    (row) =>
      row.clientAddress &&
      parseFloat(row.totalAmountDue) > 0
  ).length;

  return (
    <>
      <OnboardingProfileDialog
        open={showProfilePrompt}
        onOpenChange={setShowProfilePrompt}
        required
        title="Add your information"
        description="Every invoice needs your name and email as the sender. Saved on this device and reused for future invoices."
      />

      <div className="flex justify-center px-2 sm:px-4">
        <WalletConnectionAlert
          show={showWalletAlert}
          message="Connect your wallet to create batch invoices"
          onDismiss={() => setShowWalletAlert(false)}
        />
      </div>

      <div className={PAGE_CONTAINER}>
        {/* Header */}
        <div className={PAGE_HEADER}>
          <h2 className="text-2xl sm:text-3xl font-bold text-white mb-2">
            Create Multiple Invoices
          </h2>

          <p className="text-sm sm:text-base text-gray-300">
            Create a batch of invoices in a single transaction to save on gas
            fees
          </p>

          <SenderSummary className="mt-1" />
        </div>

        {/* Date Selection */}
        <div className={cn(CARD, SECTION_GAP)}>
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-start sm:items-center gap-4 sm:gap-6">
            <div className="flex items-center space-x-3 w-full sm:w-auto">
              <div className="flex items-center justify-center gap-3">
                <Label className="text-sm font-medium text-gray-700 mb-1">
                  Batch Size
                </Label>

                <div className="text-xl font-semibold text-gray-900">
                  {invoiceRows.length}
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center space-y-2 sm:space-y-0 sm:space-x-3 text-gray-700 w-full sm:w-auto">
              <Label className="text-sm font-medium text-gray-700">
                Issued Date
              </Label>

              <Button
                variant="outline"
                className="w-full sm:w-[220px] justify-start text-left font-normal"
              >
                <CalendarIcon className="mr-2 h-4 w-4" />
                {format(issueDate, "PPP")}
              </Button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center space-y-2 sm:space-y-0 sm:space-x-3 text-gray-700 w-full sm:w-auto">
              <Label className="text-sm font-medium text-gray-700">
                Due Date
              </Label>

              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className="w-full sm:w-[220px] justify-start text-left font-normal"
                  >
                    <CalendarIcon className="mr-2 h-4 w-4" />

                    {dueDate ? (
                      format(dueDate, "PPP")
                    ) : (
                      <span className="text-gray-500">Pick a date</span>
                    )}
                  </Button>
                </PopoverTrigger>

                <PopoverContent
                  className="w-auto p-0"
                  align="start"
                >
                  <Calendar
                    mode="single"
                    selected={dueDate}
                    onSelect={(date) => {
                      if (date) {
                        setDueDate(date);
                      }
                    }}
                    initialFocus
                    disabled={(date) => date < new Date()}
                  />
                </PopoverContent>
              </Popover>
            </div>
          </div>
        </div>

        {/* Summary Stats */}
        <div className="w-full bg-gray-800 text-white p-4 sm:p-6 rounded-lg mb-6 sm:mb-8 shadow-sm overflow-hidden">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-6 text-center">
            <div>
              <div className="text-xl sm:text-2xl font-bold">
                {invoiceRows.length}
              </div>

              <div className="text-gray-300 text-xs sm:text-sm">
                Total Invoices
              </div>
            </div>

            <div>
              <div className="text-xl sm:text-2xl font-bold">
                {validInvoices}
              </div>

              <div className="text-gray-300 text-xs sm:text-sm">
                Valid Invoices
              </div>
            </div>

            <div>
              <div className="text-xl sm:text-2xl font-bold">
                {formatInvoiceAmountDisplay(totalBatchAmount)}
              </div>

              <div className="text-gray-300 text-xs sm:text-sm">
                Total Amount (
                {useCustomToken
                  ? verifiedToken?.symbol || "TOKEN"
                  : selectedToken?.symbol || "TOKEN"}
                )
              </div>
            </div>

            <div>
              <div className="text-xl sm:text-2xl font-bold">
                1
              </div>

              <div className="text-gray-300 text-xs sm:text-sm">
                {validInvoices > 1
                  ? t("transactionInsteadOf", {
                    count: validInvoices,
                  })
                  : t("transaction")}
              </div>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit}>
          {/* Token Selection */}
          <div className={cn(CARD, SECTION_GAP)}>
            <h3 className="text-lg font-semibold text-gray-800 mb-4">
              Payment Currency
            </h3>

            <div className="space-y-4">
              <ToggleSwitch
                enabled={useCustomToken}
                onChange={(enabled) => {
                  beginTokenRequest();
                  setUseCustomToken(enabled);
                }}
                leftLabel="Select Token"
                rightLabel="Input Custom Token"
              />

              <div className="w-full">
                {!useCustomToken ? (
                  <>
                    <Label className="block text-sm font-medium text-gray-700 mb-2">
                      Choose from Available Tokens
                    </Label>

                    <TokenPicker
                      selected={selectedToken}
                      onSelect={async (token) => {
                        const address =
                          token.contract_address || token.address;

                        const isCurrent = beginTokenRequest();

                        const decimals = await resolveTokenDecimals(
                          address,
                          token.decimals
                        );

                        if (!isCurrent()) return false;

                        if (decimals === null) {
                          toast.error(
                            "Failed to fetch token decimals for selected token"
                          );

                          return false;
                        }

                        setSelectedToken({
                          address,
                          symbol: token.symbol,
                          name: token.name,
                          logo: token.image,
                          decimals,
                        });

                        toast.success(`Selected ${token.symbol}`);

                        return true;
                      }}
                      chainId={account?.chainId || 1}
                      disabled={loading}
                      className="w-full"
                      allowCustom={false}
                    />
                  </>
                ) : (
                  <>
                    <Label className="block text-sm font-medium text-gray-700 mb-2">
                      Custom Token Contract Address
                    </Label>

                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
                      <div className="flex items-start gap-3">
                        <Coins className="w-5 h-5 text-blue-600 mt-1" />

                        <div>
                          <h4 className="font-medium text-blue-900 mb-1">
                            Custom Token Setup
                          </h4>

                          <p className="text-sm text-blue-700">
                            Enter the contract address of the ERC-20 token you
                            want to use.
                          </p>
                        </div>
                      </div>
                    </div>

                    <Input
                      placeholder="0x... (Enter token contract address)"
                      value={customTokenAddress}
                      onChange={(e) => {
                        beginTokenRequest();

                        const address = e.target.value;

                        setCustomTokenAddress(address);

                        if (!address || !ethers.isAddress(address)) {
                          setTokenVerificationState("idle");
                          setVerifiedToken(null);
                        } else if (ethers.isAddress(address)) {
                          verifyToken(address);
                        }
                      }}
                      className="h-12 bg-gray-50 text-gray-700 border-gray-200"
                      disabled={loading}
                    />

                    {tokenVerificationState === "verifying" && (
                      <div className="flex items-center gap-2 p-3 bg-yellow-50 rounded-lg border border-yellow-200 mt-3">
                        <Loader2 className="h-4 w-4 animate-spin text-yellow-600" />

                        <span className="text-yellow-700 text-sm">
                          Verifying token contract...
                        </span>
                      </div>
                    )}

                    {tokenVerificationState === "success" &&
                      verifiedToken && (
                        <div className="mt-3">
                          <CustomTokenDetails token={verifiedToken} />

                          <TokenIntegrationRequest
                            address={customTokenAddress}
                          />
                        </div>
                      )}

                    {tokenVerificationState === "error" && (
                      <div className="bg-red-50 p-3 rounded-lg border border-red-200 mt-3">
                        <div className="flex items-center gap-2">
                          <XCircle className="h-5 w-5 text-red-500" />

                          <div>
                            <p className="text-sm text-red-600 font-medium">
                              Token verification failed
                            </p>

                            <p className="text-xs text-red-500 mt-1">
                              Please check the contract address and try again.
                            </p>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Invoice Rows */}
          <div className="w-full mb-6 sm:mb-8 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xl font-bold text-white">
                Invoices
              </h3>

              <Button
                type="button"
                onClick={addInvoiceRow}
                disabled={
                  invoiceRows.length >= getMaxInvoicesPerBatch(chainId)
                }
                className="bg-green-600 hover:bg-green-700 text-white flex items-center gap-2"
              >
                <PlusIcon className="w-4 h-4" />
                Add Invoice
              </Button>
            </div>

            {invoiceRows.length >= getMaxInvoicesPerBatch(chainId) && (
              <p className="text-sm text-amber-400">
                A batch can hold at most{" "}
                {getMaxInvoicesPerBatch(chainId)} invoices so the transaction
                fits in a block. Submit this batch, then create another for
                the rest.
              </p>
            )}

            {invoiceRows.map((row, rowIndex) => (
              <div
                key={rowIndex}
                className="border border-gray-200 rounded-lg bg-white shadow-sm"
              >
                {/* Invoice Header */}
                <div
                  className={cn(
                    "flex items-center justify-between p-4 cursor-pointer transition-colors",
                    expandedInvoice === rowIndex
                      ? "bg-gray-50 border-b"
                      : "hover:bg-gray-50"
                  )}
                  onClick={() =>
                    setExpandedInvoice(
                      expandedInvoice === rowIndex ? -1 : rowIndex
                    )
                  }
                >
                  <div className="flex items-center gap-3">
                    {expandedInvoice === rowIndex ? (
                      <ChevronDown className="w-5 h-5 text-gray-500" />
                    ) : (
                      <ChevronRight className="w-5 h-5 text-gray-500" />
                    )}

                    <span className="font-semibold text-gray-800">
                      Invoice #{rowIndex + 1}
                    </span>

                    {row.clientAddress &&
                      parseFloat(row.totalAmountDue) > 0 ? (
                      <CheckCircle2 className="w-4 h-4 text-green-500" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-yellow-500" />
                    )}
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <div className="text-sm text-gray-500">
                        {row.clientAddress
                          ? `${row.clientAddress.slice(
                            0,
                            8
                          )}...${row.clientAddress.slice(-6)}`
                          : "No client"}
                      </div>

                      <div className="font-semibold text-gray-800">
                        {formatInvoiceAmountDisplay(row.totalAmountDue)}{" "}
                        {useCustomToken
                          ? verifiedToken?.symbol || "TOKEN"
                          : selectedToken?.symbol || "TOKEN"}
                      </div>
                    </div>

                    {invoiceRows.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-red-600 hover:text-red-800"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeInvoiceRow(rowIndex);
                        }}
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Invoice Content */}
                {expandedInvoice === rowIndex && (
                  <div className="p-6">
                    {/* Client Information */}
                    <div className="w-full border border-gray-200 p-3 sm:p-4 rounded-lg bg-gray-50 mb-4 sm:mb-6 overflow-hidden">
                      <h4 className="text-md font-semibold mb-4 text-gray-800">
                        Client Information
                      </h4>

                      <div className="mb-4">
                        <Label className="text-sm font-medium text-gray-700 mb-2 block">
                          Client Wallet Address{" "}
                          <span className="text-red-500">*</span>
                        </Label>

                        <Input
                          placeholder="Client Wallet Address"
                          className={`w-full bg-white border-gray-300 text-black ${clientAddressErrors[rowIndex]
                              ? "border-red-500"
                              : ""
                            }`}
                          value={row.clientAddress}
                          onChange={(e) =>
                            handleInvoiceChange(
                              rowIndex,
                              "clientAddress",
                              e.target.value
                            )
                          }
                          onBlur={(e) =>
                            validateClientAddress(
                              rowIndex,
                              e.target.value
                            )
                          }
                        />

                        {clientAddressErrors[rowIndex] && (
                          <div className="mt-2 flex items-center gap-2 text-sm text-red-600">
                            <AlertCircle className="h-4 w-4" />
                            <span>
                              {clientAddressErrors[rowIndex]}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <Label className="text-sm font-medium text-gray-700">
                            First Name{" "}
                            <span className="text-red-500">*</span>
                          </Label>

                          <Input
                            placeholder="Client First Name"
                            className={`w-full mt-1 border-gray-300 text-black ${fieldErrors[`${rowIndex}_clientFname`]
                                ? "border-red-500"
                                : ""
                              }`}
                            value={row.clientFname}
                            onChange={(e) =>
                              handleInvoiceChange(
                                rowIndex,
                                "clientFname",
                                e.target.value
                              )
                            }
                          />

                          {fieldErrors[`${rowIndex}_clientFname`] && (
                            <div className="text-red-600 text-xs mt-1">
                              {fieldErrors[`${rowIndex}_clientFname`]}
                            </div>
                          )}
                        </div>

                        <div>
                          <Label className="text-sm font-medium text-gray-700">
                            Last Name
                          </Label>

                          <Input
                            placeholder="Client Last Name"
                            className="w-full mt-1 border-gray-300 text-black"
                            value={row.clientLname}
                            onChange={(e) =>
                              handleInvoiceChange(
                                rowIndex,
                                "clientLname",
                                e.target.value
                              )
                            }
                          />
                        </div>

                        <div>
                          <Label className="text-sm font-medium text-gray-700">
                            Email{" "}
                            <span className="text-red-500">*</span>
                          </Label>

                          <Input
                            type="email"
                            placeholder="client@example.com"
                            className={`w-full mt-1 border-gray-300 text-black ${fieldErrors[`${rowIndex}_clientEmail`]
                                ? "border-red-500"
                                : ""
                              }`}
                            value={row.clientEmail}
                            onChange={(e) =>
                              handleInvoiceChange(
                                rowIndex,
                                "clientEmail",
                                e.target.value
                              )
                            }
                          />

                          {fieldErrors[`${rowIndex}_clientEmail`] && (
                            <div className="text-red-600 text-xs mt-1">
                              {fieldErrors[`${rowIndex}_clientEmail`]}
                            </div>
                          )}
                        </div>

                        <div>
                          <Label className="text-sm font-medium text-gray-700">
                            Country
                          </Label>

                          <div className="mt-1">
                            <CountryPicker
                              value={row.clientCountry}
                              onChange={(value) =>
                                updateInvoiceRow(
                                  rowIndex,
                                  "clientCountry",
                                  value
                                )
                              }
                              placeholder="Select country"
                              className="w-full border-gray-300 text-black"
                              disabled={loading}
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Invoice Items */}
                    <div className="w-full bg-white rounded-lg border border-gray-200">
                      <div className="bg-gray-100 px-4 py-3 rounded-t-lg">
                        <h4 className="font-semibold text-gray-800">
                          Invoice Items
                        </h4>
                      </div>

                      <div
                        className="hidden md:grid bg-gray-50 text-gray-700 py-3 px-4 font-medium text-sm border-b items-center"
                        style={{
                          gridTemplateColumns:
                            "repeat(16, minmax(0, 1fr))",
                        }}
                      >
                        <div className="col-span-4">
                          DESCRIPTION
                        </div>

                        <div className="col-span-1">
                          QTY
                        </div>

                        <div className="col-span-2">
                          UNIT PRICE
                        </div>

                        <div className="col-span-3">
                          <div className="flex flex-row gap-1 items-center whitespace-nowrap">
                            DISCOUNT

                            <AmountTypeToggle
                              value={
                                row.itemData[0]?.discountType || "amount"
                              }
                              onChange={(newType) => {
                                setInvoiceRows((prev) =>
                                  prev.map((r, ri) => {
                                    if (ri !== rowIndex) return r;

                                    return {
                                      ...r,
                                      itemData: r.itemData.map((item) => {
                                        const updated = {
                                          ...item,
                                          discountType: newType,
                                        };

                                        const { valid } =
                                          getLineAmountDetails(updated);

                                        updated.amount = valid
                                          ? getSafeLineAmountDisplay(updated)
                                          : "";

                                        return updated;
                                      }),
                                    };
                                  })
                                );
                              }}
                            />
                          </div>
                        </div>

                        <div className="col-span-3">
                          <div className="flex flex-row gap-1 items-center whitespace-nowrap">
                            TAX

                            <AmountTypeToggle
                              value={
                                row.itemData[0]?.taxType || "percentage"
                              }
                              onChange={(newType) => {
                                setInvoiceRows((prev) =>
                                  prev.map((r, ri) => {
                                    if (ri !== rowIndex) return r;

                                    return {
                                      ...r,
                                      itemData: r.itemData.map((item) => {
                                        const updated = {
                                          ...item,
                                          taxType: newType,
                                        };

                                        const { valid } =
                                          getLineAmountDetails(updated);

                                        updated.amount = valid
                                          ? getSafeLineAmountDisplay(updated)
                                          : "";

                                        return updated;
                                      }),
                                    };
                                  })
                                );
                              }}
                            />
                          </div>
                        </div>

                        <div className="col-span-2">
                          AMOUNT
                        </div>

                        <div className="col-span-1">
                          ACTION
                        </div>
                      </div>

                      <div className="p-2 sm:p-4">
                        {row.itemData.map((item, itemIndex) => (
                          <div
                            className="flex flex-col md:grid gap-3 md:gap-2 items-start py-3 px-4 border-b border-gray-100 last:border-0 relative"
                            style={{
                              gridTemplateColumns:
                                "repeat(16, minmax(0, 1fr))",
                              zIndex: Math.max(
                                1,
                                row.itemData.length - itemIndex
                              ),
                            }}
                            key={item.id}
                          >
                            <div className="md:col-span-4 w-full">
                              <label className="text-xs font-medium text-gray-600 mb-1 block md:hidden">
                                Description{" "}
                                <span className="text-red-500">*</span>
                              </label>

                              <ProductAutocompleteInput
                                inputRef={(el) =>
                                (itemRefs.current[
                                  `${rowIndex}-${itemIndex}`
                                ] = el)
                                }
                                placeholder="Enter Description"
                                className={`w-full border-gray-300 text-black ${rowItemErrors[
                                    `${rowIndex}_${itemIndex}`
                                  ]?.description
                                    ? "border-red-500"
                                    : ""
                                  }`}
                                name="description"
                                value={item.description}
                                onChange={(e) =>
                                  handleItemData(
                                    e,
                                    rowIndex,
                                    itemIndex
                                  )
                                }
                                onSelectProduct={(product) =>
                                  handleProductSelect(
                                    product,
                                    rowIndex,
                                    itemIndex
                                  )
                                }
                                catalogMetadata={catalogMetadata}
                              />

                              {rowItemErrors[
                                `${rowIndex}_${itemIndex}`
                              ]?.description && (
                                  <div className="mt-1 flex items-center gap-1 text-xs text-red-600">
                                    <AlertCircle className="h-3 w-3 shrink-0" />
                                    <span>
                                      {
                                        rowItemErrors[
                                          `${rowIndex}_${itemIndex}`
                                        ].description
                                      }
                                    </span>
                                  </div>
                                )}
                            </div>

                            <div className="grid grid-cols-2 gap-2 md:contents">
                              <div className="md:col-span-1">
                                <label className="text-xs font-medium text-gray-600 mb-1 block md:hidden">
                                  Qty{" "}
                                  <span className="text-red-500">*</span>
                                </label>

                                <Input
                                  type="number"
                                  placeholder="0"
                                  className={`w-full border-gray-300 text-black ${rowItemErrors[
                                      `${rowIndex}_${itemIndex}`
                                    ]?.qty
                                      ? "border-red-500"
                                      : ""
                                    }`}
                                  name="qty"
                                  min="0"
                                  step="any"
                                  value={item.qty}
                                  onChange={(e) =>
                                    handleItemData(
                                      e,
                                      rowIndex,
                                      itemIndex
                                    )
                                  }
                                />

                                {rowItemErrors[
                                  `${rowIndex}_${itemIndex}`
                                ]?.qty && (
                                    <div className="mt-1 flex items-center gap-1 text-xs text-red-600">
                                      <AlertCircle className="h-3 w-3 shrink-0" />
                                      <span>
                                        {
                                          rowItemErrors[
                                            `${rowIndex}_${itemIndex}`
                                          ].qty
                                        }
                                      </span>
                                    </div>
                                  )}
                              </div>

                              <div className="md:col-span-2">
                                <label className="text-xs font-medium text-gray-600 mb-1 block md:hidden">
                                  Unit Price{" "}
                                  <span className="text-red-500">*</span>
                                </label>

                                <Input
                                  type="number"
                                  placeholder="0"
                                  className={`w-full border-gray-300 text-black ${rowItemErrors[
                                      `${rowIndex}_${itemIndex}`
                                    ]?.unitPrice
                                      ? "border-red-500"
                                      : ""
                                    }`}
                                  name="unitPrice"
                                  min="0"
                                  step="any"
                                  value={item.unitPrice}
                                  onChange={(e) =>
                                    handleItemData(
                                      e,
                                      rowIndex,
                                      itemIndex
                                    )
                                  }
                                />

                                {rowItemErrors[
                                  `${rowIndex}_${itemIndex}`
                                ]?.unitPrice && (
                                    <div className="mt-1 flex items-center gap-1 text-xs text-red-600">
                                      <AlertCircle className="h-3 w-3 shrink-0" />
                                      <span>
                                        {
                                          rowItemErrors[
                                            `${rowIndex}_${itemIndex}`
                                          ].unitPrice
                                        }
                                      </span>
                                    </div>
                                  )}
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-2 md:contents">
                              <div className="md:col-span-3">
                                <label className="text-xs font-medium text-gray-600 mb-1 flex items-center justify-between md:hidden">
                                  Discount

                                  <AmountTypeToggle
                                    value={
                                      item.discountType || "amount"
                                    }
                                    onChange={(newType) => {
                                      setInvoiceRows((prev) =>
                                        prev.map((r, ri) => {
                                          if (ri !== rowIndex) return r;

                                          return {
                                            ...r,
                                            itemData: r.itemData.map(
                                              (it, idx) => {
                                                if (idx !== itemIndex) {
                                                  return it;
                                                }

                                                const updated = {
                                                  ...it,
                                                  discountType: newType,
                                                };

                                                const { valid } =
                                                  getLineAmountDetails(
                                                    updated
                                                  );

                                                updated.amount = valid
                                                  ? getSafeLineAmountDisplay(
                                                    updated
                                                  )
                                                  : "";

                                                return updated;
                                              }
                                            ),
                                          };
                                        })
                                      );
                                    }}
                                  />
                                </label>

                                <Input
                                  type="number"
                                  placeholder={
                                    item.discountType === "percentage"
                                      ? "0"
                                      : "Flat amount"
                                  }
                                  className="w-full border-gray-300 text-black"
                                  name="discount"
                                  min="0"
                                  step="any"
                                  value={item.discount}
                                  onChange={(e) =>
                                    handleItemData(
                                      e,
                                      rowIndex,
                                      itemIndex
                                    )
                                  }
                                  onKeyDown={(e) => {
                                    if (
                                      ["e", "E", "+", "-"].includes(e.key)
                                    ) {
                                      e.preventDefault();
                                    }
                                  }}
                                />
                              </div>

                              <div className="md:col-span-3">
                                <label className="text-xs font-medium text-gray-600 mb-1 flex items-center justify-between md:hidden">
                                  Tax

                                  <AmountTypeToggle
                                    value={
                                      item.taxType || "percentage"
                                    }
                                    onChange={(newType) => {
                                      setInvoiceRows((prev) =>
                                        prev.map((r, ri) => {
                                          if (ri !== rowIndex) return r;

                                          return {
                                            ...r,
                                            itemData: r.itemData.map(
                                              (it, idx) => {
                                                if (idx !== itemIndex) {
                                                  return it;
                                                }

                                                const updated = {
                                                  ...it,
                                                  taxType: newType,
                                                };

                                                const { valid } =
                                                  getLineAmountDetails(
                                                    updated
                                                  );

                                                updated.amount = valid
                                                  ? getSafeLineAmountDisplay(
                                                    updated
                                                  )
                                                  : "";

                                                return updated;
                                              }
                                            ),
                                          };
                                        })
                                      );
                                    }}
                                  />
                                </label>

                                <Input
                                  type="number"
                                  placeholder={
                                    item.taxType === "amount"
                                      ? "Flat amount"
                                      : "0"
                                  }
                                  className="w-full border-gray-300 text-black"
                                  name="tax"
                                  min="0"
                                  step="any"
                                  value={item.tax}
                                  onChange={(e) =>
                                    handleItemData(
                                      e,
                                      rowIndex,
                                      itemIndex
                                    )
                                  }
                                />
                              </div>
                            </div>

                            <div className="flex items-center justify-between md:contents">
                              <div className="md:col-span-2 flex-1">
                                <label className="text-xs font-medium text-gray-600 mb-1 block md:hidden">
                                  Amount
                                </label>

                                <div className="bg-gray-100 px-3 py-2 rounded border text-gray-700 font-mono text-sm">
                                  {item.amount === ""
                                    ? "-"
                                    : formatInvoiceAmountDisplay(
                                      item.amount
                                    )}
                                </div>
                              </div>

                              <div className="md:col-span-1 flex justify-center md:justify-center">
                                {row.itemData.length > 1 && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="text-red-600 hover:text-red-800"
                                    onClick={() => {
                                      setInvoiceRows((prev) =>
                                        prev.map((r, ri) => {
                                          if (ri !== rowIndex) return r;

                                          return {
                                            ...r,
                                            itemData: r.itemData.filter(
                                              (_, ii) =>
                                                ii !== itemIndex
                                            ),
                                          };
                                        })
                                      );
                                    }}
                                  >
                                    <X className="h-4 w-4" />
                                  </Button>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Invoice Total */}
                      <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 p-3 sm:p-4 bg-gray-50 border-t">
                        <Button
                          type="button"
                          onClick={() => addItem(rowIndex)}
                          className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 flex items-center justify-center gap-2"
                        >
                          <PlusIcon className="h-4 w-4" />
                          Add Item
                        </Button>

                        <div className="bg-white p-3 rounded-lg border border-gray-200">
                          <div className="flex items-center justify-between sm:justify-start gap-2 sm:gap-4">
                            <span className="font-medium text-gray-700 text-sm sm:text-base">
                              Total:
                            </span>

                            <span className="font-bold text-base sm:text-lg text-gray-900">
                              {formatInvoiceAmountDisplay(
                                row.totalAmountDue
                              )}{" "}
                              {useCustomToken
                                ? verifiedToken?.symbol || "TOKEN"
                                : selectedToken?.symbol || "TOKEN"}
                            </span>
                          </div>

                          {rowTotalErrors[rowIndex] && (
                            <div className="flex items-center gap-1.5 mt-1 text-red-600">
                              <AlertCircle className="w-4 h-4" />

                              <span className="text-sm font-medium">
                                {rowTotalErrors[rowIndex]}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Form Actions */}
          <div className="flex justify-center px-4">
            <Button
              className="bg-green-600 hover:bg-green-700 w-full sm:w-auto px-6 sm:px-8 py-3 text-white text-base sm:text-lg font-semibold"
              type="submit"
              disabled={
                loading ||
                profileLoading ||
                !isConnected ||
                validInvoices === 0
              }
            >
              {loading ? (
                <div className="flex items-center justify-center gap-2">
                  <Loader2 className="animate-spin h-4 w-4 sm:h-5 sm:w-5" />

                  <span className="text-sm sm:text-base">
                    Creating {validInvoices} Invoices...
                  </span>
                </div>
              ) : (
                <div className="flex items-center justify-center gap-2">
                  <Receipt className="w-4 h-4 sm:w-5 sm:h-5" />

                  <span className="text-sm sm:text-base">
                    Create {validInvoices} Invoices (Batch)
                  </span>
                </div>
              )}
            </Button>
          </div>

          {validInvoices === 0 && (
            <div className="flex justify-center mt-4 px-4">
              <div className="bg-yellow-50 border border-yellow-200 text-yellow-800 px-4 py-3 rounded-lg flex items-center gap-2 text-sm">
                <AlertTriangle className="w-5 h-5 flex-shrink-0" />

                <span>
                  Please add at least one valid invoice with client address
                  and items
                </span>
              </div>
            </div>
          )}
        </form>
      </div>
    </>
  );
}

export default CreateInvoicesBatch;
