// Shared inventory-health computation — variant-aware low/out-of-stock truth.
// Extracted so the admin analytics endpoint and the wiki digest can never
// drift apart on what "low stock" means. A variant product counts as low when
// ANY active variant is at/below its threshold, because that is the constraint
// customers actually hit; base stock only for non-variant products.
async function computeInventoryHealth(Product) {
  const tracked = await Product.find({ trackInventory: true })
    .select('name stockQuantity reservedQuantity lowStockThreshold hasVariants variants inStock')
    .lean();
  let lowStockCount = 0;
  let outOfStockCount = 0;
  const lowStockNames = [];
  const outOfStockNames = [];
  for (const product of tracked) {
    const threshold = Number(product.lowStockThreshold ?? 5);
    let available;
    if (product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0) {
      const actives = product.variants.filter((v) => v && v.inStock !== false);
      const pools = actives.length > 0 ? actives : product.variants;
      available = Math.min(...pools.map((v) => Math.max(0, Number(v.stockQuantity || 0) - Number(v.reservedQuantity || 0))));
    } else {
      available = Math.max(0, Number(product.stockQuantity || 0) - Number(product.reservedQuantity || 0));
    }
    if (available <= threshold) {
      lowStockCount += 1;
      lowStockNames.push(product.name);
    }
    if (available === 0) {
      outOfStockCount += 1;
      outOfStockNames.push(product.name);
    }
  }
  return { lowStockCount, outOfStockCount, lowStockNames, outOfStockNames };
}

module.exports = { computeInventoryHealth };
