module.exports = {
  rootDir: ".",
  testEnvironment: "node",
  extensionsToTreatAsEsm: [".jsx"],
  moduleNameMapper: { "^@/(.*)$": "<rootDir>/src/$1" },
  transform: {
    "^.+\\.jsx$": ["babel-jest", { presets: [["@babel/preset-react", { runtime: "automatic" }]] }],
  },
  testMatch: ["<rootDir>/tests/**/*.test.[jt]s?(x)"],
  globalSetup: "<rootDir>/tests/setupTimezone.cjs",
  collectCoverageFrom: [
    "src/utils/invoiceCalculations.js",
    "src/utils/invoiceValidation.js",
    "src/utils/invoicePagination.js",
    "src/utils/documentMeta.js",
    "src/utils/paymentToken.js",
    "src/services/relay/invoiceCrypto.js",
    "src/services/relay/invoiceHashUtils.js",
    "src/services/relay/relayInvoiceMessaging.js",
    "src/services/relay/relayKeyManager.js",
  ],
  coverageDirectory: "<rootDir>/coverage",
};
