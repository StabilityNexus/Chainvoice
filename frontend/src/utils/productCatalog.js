export const isValidProductName = (name) =>
  typeof name === 'string' && name.trim().length > 0;
