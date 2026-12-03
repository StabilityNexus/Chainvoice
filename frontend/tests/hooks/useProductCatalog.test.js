/** @jest-environment jsdom */
import { jest } from '@jest/globals';
import { act, renderHook, waitFor, cleanup } from '@testing-library/react';

const storage = new Map();
const set = jest.fn(async (key, value) => storage.set(key, value));
jest.unstable_mockModule('idb-keyval', () => ({
  get: jest.fn(async (key) => storage.get(key)),
  set,
  del: jest.fn(async (key) => storage.delete(key)),
}));
const { useProductCatalog } = await import('../../src/hooks/useProductCatalog.js');

const CATALOG_KEY = 'chainvoice_product_catalog';
const URL_KEY = 'chainvoice_product_catalog_last_url';
const validProduct = { name: 'Consulting', price: 100 };
const file = (rows) => ({ name: 'catalog.json', text: async () => JSON.stringify(rows) });
const originalFetch = globalThis.fetch;

beforeEach(() => {
  storage.clear();
  set.mockClear();
  window.dispatchEvent(new CustomEvent('chainvoice:product-catalog-updated', { detail: null }));
});

afterEach(async () => {
  // Clear the module cache via the public API before the hooks unmount.
  const { result } = renderHook(() => useProductCatalog());
  await act(async () => { await result.current.clearCatalog(); });
  cleanup();
  globalThis.fetch = originalFetch;
});

async function loadedHook() {
  const hook = renderHook(() => useProductCatalog());
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
}

it.each([
  ['object', { en: 'Consulting' }],
  ['array', ['Consulting']],
  ['number', 123],
  ['boolean', true],
  ['null', null],
  ['empty string', ''],
  ['whitespace', ' \t '],
])('rejects a %s name without replacing the active or stored catalog', async (_label, name) => {
  const { result } = await loadedHook();
  await act(async () => { await result.current.importFromFile(file([validProduct])); });
  const previous = result.current.catalogMetadata;
  const other = await loadedHook();
  set.mockClear();

  await act(async () => {
    await expect(result.current.importFromFile(file([validProduct, { name, price: 10 }])))
      .rejects.toThrow(/name.*description/);
  });

  expect(set).not.toHaveBeenCalled();
  expect(storage.get(CATALOG_KEY)).toBe(previous);
  expect(result.current.catalogMetadata).toBe(previous);
  expect(other.result.current.catalogMetadata).toBe(previous);
});

it('rejects an object-valued description alias with a useful row error', async () => {
  const { result } = await loadedHook();
  await expect(result.current.importFromFile(file([
    validProduct, { description: { en: 'Support' }, unit_price: 50 },
  ]))).rejects.toThrow("Invalid product name in row 2: 'name' (or 'description') must be non-empty text");
  expect(set).not.toHaveBeenCalled();
});

it.each([
  ['JSON', file([{ ' Description ': '  Support  ', unit_price: 50 }])],
  ['CSV', { name: 'catalog.csv', text: async () => 'description,unit_price\n  Support  ,50' }],
])('preserves text normalization and aliases for %s imports', async (format, input) => {
  const { result } = await loadedHook();
  await act(async () => {
    await expect(result.current.importFromFile(input)).resolves.toEqual({ success: true, count: 1, format });
  });
  expect(result.current.catalogMetadata.data).toEqual([
    { name: 'Support', price: format === 'JSON' ? 50 : '50' },
  ]);
});

it.each([true, false])('preserves JSON validation errors for URL imports (persist: %s)', async (persistUrl) => {
  storage.set(URL_KEY, 'https://example.com/previous.json');
  const { result } = await loadedHook();
  await act(async () => { await result.current.importFromFile(file([validProduct])); });
  const previous = result.current.catalogMetadata;
  set.mockClear();
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    text: async () => JSON.stringify([{ name: { en: 'Consulting' }, price: 100 }]),
  }));

  await expect(result.current.importFromURL('https://example.com/catalog.json', { persistUrl }))
    .rejects.toThrow('Invalid product name in row 1');

  expect(set).not.toHaveBeenCalled();
  expect(result.current.catalogMetadata).toBe(previous);
  expect(storage.get(CATALOG_KEY)).toBe(previous);
  expect(storage.get(URL_KEY)).toBe('https://example.com/previous.json');
  expect(result.current.savedUrl).toBe('https://example.com/previous.json');
});

it.each([
  ['{}', 'JSON must be an array of objects'],
  ['[{"name":"Consulting"}]', 'Missing required fields'],
  ['[{"name":"Consulting","price":{}}]', 'Invalid numeric fields'],
])('does not retry structurally invalid JSON as CSV: %s', async (text, error) => {
  const { result } = await loadedHook();
  globalThis.fetch = jest.fn(async () => ({ ok: true, text: async () => text }));
  await expect(result.current.importFromURL('https://example.com/catalog.json')).rejects.toThrow(error);
  expect(set).not.toHaveBeenCalled();
});

it.each([
  ['JSON', JSON.stringify([validProduct]), 100],
  ['CSV', 'name,price\nConsulting,100', '100'],
])('still imports valid %s from a URL', async (_format, text, price) => {
  const { result } = await loadedHook();
  globalThis.fetch = jest.fn(async () => ({ ok: true, text: async () => text }));
  await act(async () => {
    await expect(result.current.importFromURL('https://example.com/catalog')).resolves.toMatchObject({ success: true, count: 1 });
  });
  expect(storage.get(CATALOG_KEY).data).toEqual([{ name: 'Consulting', price }]);
});
