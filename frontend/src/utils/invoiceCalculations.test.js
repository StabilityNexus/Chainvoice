
import { describe, expect, test } from "vitest";
import { formatInvoiceAmountDisplay } from "./invoiceCalculations";

describe("formatInvoiceAmountDisplay", () => {
    test.each([
        [
            "preserves digits beyond four decimal places",
            "1.234567890123456789",
            "1.234567890123456789",
        ],
        ["removes trailing fractional zeros", "1.2300", "1.23"],
        ["preserves integer zeros", "100", "100"],
        ["formats zero", "0.000", "0"],
        ["formats negative zero", "-0.000", "0"],
        ["formats integer zero", "0", "0"],
        ["returns empty string for blank input", "", ""],
        ["returns empty string for null", null, ""],
        ["returns empty string for undefined", undefined, ""],
    ])("%s", (_description, input, expected) => {
        expect(formatInvoiceAmountDisplay(input)).toBe(expected);
    });
});
