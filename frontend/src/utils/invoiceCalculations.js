
import { formatUnits, parseUnits } from "ethers";

export const INVOICE_DECIMALS = 18;

const ONE_INVOICE_UNIT = parseUnits("1", INVOICE_DECIMALS);
const HUNDRED_INVOICE_UNITS = parseUnits("100", INVOICE_DECIMALS);

/**
 * Converts a numeric input into its 18-decimal BigInt representation.
 * Returns null when the input is invalid.
 */
export const parseNumericInputToWei = (value) => {
  const normalized = String(value ?? "").trim();

  if (!normalized) return 0n;

  if (
    normalized === "." ||
    normalized === "-" ||
    !/^-?\d*(\.\d*)?$/.test(normalized)
  ) {
    return null;
  }

  try {
    return parseUnits(normalized, INVOICE_DECIMALS);
  } catch {
    return null;
  }
};

/**
 * Calculates an invoice item's amount using BigInt arithmetic.
 */
export const getLineAmountDetails = (item) => {
  const qtyWei = parseNumericInputToWei(item?.qty);
  const unitPriceWei = parseNumericInputToWei(item?.unitPrice);
  const discountWei = parseNumericInputToWei(item?.discount);
  const taxRateWei = parseNumericInputToWei(item?.tax);

  if (
    qtyWei === null ||
    unitPriceWei === null ||
    discountWei === null ||
    taxRateWei === null
  ) {
    return {
      valid: false,
      amountWei: 0n,
      lineTotalWei: 0n,
      qtyWei: 0n,
      unitPriceWei: 0n,
      discountWei: 0n,
      taxRateWei: 0n,
      taxAmountWei: 0n,
    };
  }

  const lineTotalWei = (qtyWei * unitPriceWei) / ONE_INVOICE_UNIT;

  const discountType = item?.discountType || "amount";
  const taxType = item?.taxType || "percentage";

  let finalDiscountWei = 0n;

  if (discountType === "percentage") {
    finalDiscountWei =
      (lineTotalWei * discountWei) / HUNDRED_INVOICE_UNITS;
  } else {
    finalDiscountWei = discountWei;
  }

  let taxAmountWei = 0n;

  if (taxType === "percentage") {
    taxAmountWei =
      (lineTotalWei * taxRateWei) / HUNDRED_INVOICE_UNITS;
  } else {
    taxAmountWei = taxRateWei;
  }

  const amountWei = lineTotalWei - finalDiscountWei + taxAmountWei;

  return {
    valid: true,
    amountWei,
    lineTotalWei,
    qtyWei,
    unitPriceWei,
    discountWei,
    taxRateWei,
    taxAmountWei,
  };
};

/**
 * Returns a safely formatted invoice item amount.
 */
export const getSafeLineAmountDisplay = (item) => {
  const { valid, amountWei } = getLineAmountDetails(item);

  if (!valid) return "";

  const safeAmount = amountWei < 0n ? 0n : amountWei;

  return formatUnits(safeAmount, INVOICE_DECIMALS);
};

/**
 * Preserves meaningful decimal precision while removing unnecessary
 * trailing zeros. Does not convert the value to a JavaScript number.
 */
export const formatInvoiceAmountDisplay = (value) => {
  const normalized = String(value ?? "").trim();

  if (!normalized) return "";

  const formatted = normalized.replace(
    /(\.\d*?[1-9])0+$|\.0+$/,
    "$1"
  );

  return /^-?0(?:\.0*)?$/.test(formatted) ? "0" : formatted;
};

/**
 * Adds invoice amounts without floating-point arithmetic.
 */
export const calculateBatchTotalWei = (amounts) => {
  return amounts.reduce(
    (total, amount) =>
      total +
      parseUnits(String(amount || "0"), INVOICE_DECIMALS),
    0n
  );
};
