import { describe, expect, it, jest } from "@jest/globals";

// invoiceExportHelpers reads chain metadata through wagmiChainHelpers, which
// imports the whole React app. These tests do not need a chain.
jest.unstable_mockModule("../../src/utils/wagmiChainHelpers.js", () => ({
  getWagmiChainInfo: () => null,
  getWagmiChainName: () => "Test",
}));

const { formatPartyLocation } = await import("../../src/utils/invoiceExportHelpers.js");

describe("formatPartyLocation", () => {
  it("joins city, postal code and country", () => {
    expect(
      formatPartyLocation({ city: "Pune", postalcode: "411001", country: "India" })
    ).toBe("Pune, 411001, India");
  });

  it("skips blank fields instead of leaving empty commas", () => {
    expect(formatPartyLocation({ city: "Mumbai", postalcode: "400001", country: "" })).toBe(
      "Mumbai, 400001"
    );
    expect(formatPartyLocation({ city: "", postalcode: "", country: "India" })).toBe("India");
  });

  it("treats whitespace-only fields as blank", () => {
    expect(formatPartyLocation({ city: "   ", postalcode: "", country: "India" })).toBe("India");
    expect(formatPartyLocation({ city: " Pune ", postalcode: " ", country: "India" })).toBe(
      "Pune, India"
    );
    expect(formatPartyLocation({ city: " ", postalcode: "  ", country: "\t" })).toBe("");
  });

  it("returns an empty string when no location is set", () => {
    expect(formatPartyLocation({ city: "", postalcode: "", country: "" })).toBe("");
    expect(formatPartyLocation({})).toBe("");
    expect(formatPartyLocation(undefined)).toBe("");
  });
});
