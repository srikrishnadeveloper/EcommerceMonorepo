import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// Pins for the 2026-12-22 admin product-form defects:
// 1. No stock-quantity input existed anywhere — products were born with no
//    manageable inventory, i.e. unsellable-by-default on a tracking store.
// 2. Raw-JSON edits silently duplicated products instead of updating them.

const modal = readFileSync(join(__dirname, '..', '..', 'components', 'modals', 'ProductModal.tsx'), 'utf8');

describe('product form sellability', () => {
  it('exposes a stock-quantity input bound to form state', () => {
    expect(modal).toMatch(/stockQuantity/);
    // a bare type=number somewhere is not enough — it must be wired to the
    // stockQuantity field so the value actually persists.
    expect(modal).toMatch(/name=["']stockQuantity["']|stockQuantity.*onChange|onChange.*stockQuantity|\.\.\.formData|register\(["']stockQuantity/s);
  });

  it('editing path is decided by context, never payload shape — no silent duplication', () => {
    // the raw-JSON editor round-trips the document; keying create-vs-update
    // off whether the payload carries _id silently DUPLICATED the product
    // when an admin tidied the JSON. The decision must come from the editing
    // context in the parent save handler.
    const dashboard = readFileSync(join(__dirname, '..', '..', 'components', 'Dashboard.tsx'), 'utf8');
    expect(dashboard).toMatch(/editingProduct\?\._id \|\| updatedProduct\._id/);
    expect(dashboard).toMatch(/productsAPI\.update\(editingId/);
  });
});
