import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { BACKUP_VERSION } from "@aossie-org/idb-backup";

// Keep what storeInvoice writes instead of opening a real IndexedDB.
const written = [];
jest.unstable_mockModule("idb", () => ({
  openDB: async () => ({
    put: async (_store, record) => {
      written.push(record);
    },
  }),
}));

const { storeInvoice, DB_NAME, STORE_NAME } = await import(
  "../../src/services/invoiceStorage/invoiceDB.js"
);
const { validateBackup } = await import(
  "../../src/services/invoiceStorage/invoiceBackup.js"
);

const OWNER = "0x66f820a414680B5bcda5eECA5dea238543F42054";
const CLIENT = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e";
const TOKEN = "0x0000000000000000000000000000000000000000";

function makeInvoice(overrides = {}) {
  return {
    invoiceId: "7",
    chainId: 11155111,
    from: OWNER,
    to: CLIENT,
    isPaid: false,
    isCancelled: false,
    relayDelivered: false,
    invoiceDataHash: "0x" + "11".repeat(32),
    data: {
      amountDue: "10.0",
      paymentToken: { address: TOKEN, symbol: "ETH", decimals: 18 },
      user: { address: OWNER },
      client: { address: CLIENT },
      items: [],
    },
    ...overrides,
  };
}

function backupOf(record) {
  return {
    backupVersion: BACKUP_VERSION,
    databaseName: DB_NAME,
    databaseVersion: 2,
    exportedAt: "2026-11-08T10:00:00.000Z",
    schema: {
      [STORE_NAME]: { keyPath: "compositeKey", autoIncrement: false, indexes: [] },
    },
    stores: { [STORE_NAME]: [{ key: record.compositeKey, value: record }] },
  };
}

describe("storeInvoice", () => {
  beforeEach(() => {
    written.length = 0;
  });

  it("saves addresses without the spaces a pasted address can carry", async () => {
    await storeInvoice(makeInvoice({ from: ` ${OWNER}`, to: `${CLIENT} \n` }));

    expect(written).toHaveLength(1);
    expect(written[0].from).toBe(OWNER.toLowerCase());
    expect(written[0].to).toBe(CLIENT.toLowerCase());
  });

  it("saves a record from a padded client address that backup export accepts", async () => {
    await storeInvoice(makeInvoice({ to: `${CLIENT} ` }));

    expect(() => validateBackup(backupOf(written[0]))).not.toThrow();
  });

  it.each([
    ["from", { from: "   " }],
    ["to", { to: "\t" }],
  ])("rejects a %s address that is only whitespace", async (_field, overrides) => {
    await expect(storeInvoice(makeInvoice(overrides))).rejects.toThrow(
      "storeInvoice: from and to addresses are required"
    );
    expect(written).toHaveLength(0);
  });
});
