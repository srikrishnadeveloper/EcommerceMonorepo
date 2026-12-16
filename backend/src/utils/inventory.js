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
