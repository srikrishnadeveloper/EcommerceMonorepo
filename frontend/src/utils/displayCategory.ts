// Category display defense: legacy/seeded products can carry the raw
// category ObjectId in the category field. Never render 24-hex strings —
// they read as broken data to customers.
export const displayCategory = (category: string | undefined | null): string => {
  if (!category) return '';
  return /^[0-9a-fA-F]{24}$/.test(category) ? '' : category;
};
