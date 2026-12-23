const { findMatchingVariant } = require('./orderPricing');

function inventorySelection(product, selectedSize = '', selectedColor = '') {
  if (!product?.trackInventory) {
    return { tracked: false, variant: null, available: Number.POSITIVE_INFINITY };
  }

  const variant = product.hasVariants ? findMatchingVariant(product, selectedSize, selectedColor) : null;
  if (variant) {
    return {
      tracked: true,
      variant,
      available: Math.max(0, Number(variant.stockQuantity || 0) - Number(variant.reservedQuantity || 0)),
    };
  }

  return {
    tracked: true,
    variant: null,
    available: Math.max(0, Number(product.stockQuantity || 0) - Number(product.reservedQuantity || 0)),
  };
}

function validateOrderInventory(product, quantity, selectedSize = '', selectedColor = '') {
  if (!product?.inStock) {
    return `${product?.name || 'A product'} is currently unavailable`;
  }

  // A variant product's purchasable unit is the variant, never the bare
  // product. A selection that matches no active variant (empty or fabricated)
  // must refuse here — falling through to base-inventory accounting would
  // reserve and consume stock against a bucket the warehouse never picks
  // from, corrupting both fulfillment and the inventory ledger. The storefront
  // cart is browser-local, so this server gate is the only enforcement point
  // money actually passes through.
  if (product.hasVariants && Array.isArray(product.variants) && product.variants.some(v => v && v.isActive !== false)) {
    const probe = inventorySelection(product, selectedSize, selectedColor);
    if (!probe.variant) {
      const nothingChosen = !selectedSize && !selectedColor;
      return nothingChosen
        ? `Please choose an option for ${product.name} — it is sold in multiple sizes or variants`
        : `${product.name} is not available in the selected options`;
    }
  }

  const selection = inventorySelection(product, selectedSize, selectedColor);
  if (!selection.tracked || product.allowBackorder) return null;

  if (selection.variant && selection.variant.inStock === false) {
    return `${product.name} is currently unavailable in the selected options`;
  }

  if (selection.available < quantity) {
    const optionText = selection.variant ? ' in the selected options' : '';
    return `Only ${selection.available} unit${selection.available === 1 ? '' : 's'} of ${product.name}${optionText} are available`;
  }

  return null;
}

async function reserveInventoryForItem(product, item) {
  const selection = inventorySelection(product, item.selectedSize, item.selectedColor);
  if (!selection.tracked) return selection;
  if (selection.variant) {
    await product.reserveVariantInventory(selection.variant._id, item.quantity);
  } else {
    await product.reserveInventory(item.quantity);
  }
  return selection;
}

async function releaseInventoryForItem(product, item) {
  const selection = inventorySelection(product, item.selectedSize, item.selectedColor);
  if (!selection.tracked) return;
  if (selection.variant) {
    await product.releaseVariantInventory(selection.variant._id, item.quantity);
  } else {
    await product.releaseInventory(item.quantity);
  }
}


async function restoreConsumedInventoryForItem(product, item, restoration) {
  const selection = inventorySelection(product, item.selectedSize, item.selectedColor);
  if (!selection.tracked || !restoration) return;
  if (restoration.stockRestoreQuantity === 0 && restoration.reservationRestoreQuantity === 0) return;
  if (selection.variant) {
    await product.restoreConsumedVariantInventory(selection.variant._id, restoration.stockRestoreQuantity, restoration.reservationRestoreQuantity);
  } else {
    await product.restoreConsumedInventory(restoration.stockRestoreQuantity, restoration.reservationRestoreQuantity);
  }
}

async function consumeInventoryForItem(product, item) {
  const selection = inventorySelection(product, item.selectedSize, item.selectedColor);
  if (!selection.tracked) return null;

  const stockBefore = Math.max(0, Number(selection.variant ? selection.variant.stockQuantity : product.stockQuantity) || 0);
  const reservedBefore = Math.max(0, Number(selection.variant ? selection.variant.reservedQuantity : product.reservedQuantity) || 0);

  if (selection.variant) {
    await product.updateVariantStock(selection.variant._id, item.quantity);
  } else {
    await product.updateStock(item.quantity);
  }

  // updateStock/updateVariantStock clamp at zero to support backorders. Return
  // the maximum actual decrements implied by the pre-write values so partial
  // rollback does not invent stock for backordered products.
  return {
    stockRestoreQuantity: Math.min(item.quantity, stockBefore),
    reservationRestoreQuantity: Math.min(item.quantity, reservedBefore),
  };
}

module.exports = {
  inventorySelection,
  validateOrderInventory,
  reserveInventoryForItem,
  releaseInventoryForItem,
  consumeInventoryForItem,
  restoreConsumedInventoryForItem,
};
