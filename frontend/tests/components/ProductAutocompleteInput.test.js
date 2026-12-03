/** @jest-environment jsdom */
import { jest } from '@jest/globals';
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import ProductAutocompleteInput from '../../src/components/ProductAutocompleteInput.jsx';

const invalidProducts = [
  { name: { en: 'Consulting' }, price: 100 },
  { description: { en: 'Support' }, price: 50 },
  { name: ['Consulting'], price: 100 },
  { name: true, price: 100 },
  { name: 123, price: 100 },
  { name: null, price: 100 },
  { name: '   ', price: 100 },
  null,
];
const validProduct = { name: 'Consulting', price: 100 };
const aliasProduct = { description: 'Support', price: 50 };

beforeEach(() => {
  jest.useFakeTimers();
  Element.prototype.scrollIntoView = jest.fn();
});
afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

function openSuggestions(data, value = '') {
  const onSelectProduct = jest.fn();
  const view = render(createElement(ProductAutocompleteInput, {
    value,
    onChange: jest.fn(),
    onSelectProduct,
    catalogMetadata: { source: 'json', data },
  }));
  fireEvent.focus(screen.getByRole('combobox'));
  act(() => { jest.advanceTimersByTime(250); });
  return { ...view, onSelectProduct };
}

it.each(['', 'consult'])('skips malformed stored names when searching for "%s"', (query) => {
  const { onSelectProduct } = openSuggestions([...invalidProducts, validProduct, aliasProduct], query);
  expect(screen.getAllByRole('option')).toHaveLength(query ? 1 : 2);
  expect(screen.getByRole('status').textContent).toContain('Replace or clear your catalog in Settings');
  fireEvent.click(screen.getByRole('option', { name: 'Consulting 100' }));
  expect(onSelectProduct).toHaveBeenCalledWith(validProduct);
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('keeps the input usable when all stored rows have invalid names', () => {
  const { onSelectProduct } = openSuggestions(invalidProducts);
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('invalid names');
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
  expect(onSelectProduct).not.toHaveBeenCalled();
  expect(screen.getByRole('combobox')).toBeTruthy();
});

it('only counts valid products for pagination and keyboard selection', () => {
  const products = Array.from({ length: 13 }, (_, index) => ({ name: `Product ${index}`, price: 10 }));
  const { onSelectProduct } = openSuggestions([...invalidProducts, ...products]);
  expect(screen.getAllByRole('option')).toHaveLength(12);
  fireEvent.click(screen.getByRole('button', { name: 'Load more products (1 remaining)' }));
  act(() => { jest.advanceTimersByTime(250); });
  expect(screen.getAllByRole('option')).toHaveLength(13);
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
  expect(onSelectProduct).toHaveBeenCalledWith(products[0]);
});

it('preserves valid description aliases and does not warn for a valid catalog', () => {
  const { onSelectProduct } = openSuggestions([aliasProduct]);
  expect(screen.queryByRole('status')).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: 'Support 50' }));
  expect(onSelectProduct).toHaveBeenCalledWith(aliasProduct);
});
