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


async function restoreConsumedInventoryForItem(product, item) {
  const selection = inventorySelection(product, item.selectedSize, item.selectedColor);
  if (!selection.tracked) return;
  if (selection.variant) {
    await product.restoreConsumedVariantInventory(selection.variant._id, item.quantity);
  } else {
    await product.restoreConsumedInventory(item.quantity);
  }
}

async function consumeInventoryForItem(product, item) {
  const selection = inventorySelection(product, item.selectedSize, item.selectedColor);
  if (!selection.tracked) return;
  if (selection.variant) {
    await product.updateVariantStock(selection.variant._id, item.quantity);
  } else {
    await product.updateStock(item.quantity);
  }
}

module.exports = {
  inventorySelection,
  validateOrderInventory,
  reserveInventoryForItem,
  releaseInventoryForItem,
  consumeInventoryForItem,
  restoreConsumedInventoryForItem,
};
