import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// Pin for the unpaid-fulfillment confirmation gate (shipped 2026-12-24):
// the server deliberately allows shipping unpaid orders (manual-UPI owners
// verify in their bank app before recording payment clerically), but before
// this gate a single click on "Mark as Shipped" consumed inventory on an
// order with zero recorded payment — no warning, no confirmation. The gate
// must keep intercepting shipped/delivered transitions on unpaid orders in
// BOTH the quick-action and bulk paths, and the deliberate path must remain
// threaded through skipUnpaidConfirm.

const page = readFileSync(join(__dirname, '..', '..', 'pages', 'OrderManagement.tsx'), 'utf8');

describe('unpaid fulfillment confirmation gate', () => {
  it('quick-action path intercepts unpaid orders before mutating', () => {
    expect(page).toMatch(/skipUnpaidConfirm && \(newStatus === 'shipped' \|\| newStatus === 'delivered'\)|!skipUnpaidConfirm && \(newStatus === 'shipped'/);
    expect(page).toMatch(/order\.paymentStatus === 'unpaid'/);
    expect(page).toMatch(/setUnpaidConfirm\(\{ kind: 'single'/);
  });

  it('bulk path intercepts when any selected order is unpaid', () => {
    expect(page).toMatch(/bulkStatus === 'shipped' \|\| bulkStatus === 'delivered'/);
    expect(page).toMatch(/paymentStatus === 'unpaid'\)\.length/);
    expect(page).toMatch(/setUnpaidConfirm\(\{ kind: 'bulk'/);
  });

  it('the deliberate path stays unblocked via skipUnpaidConfirm threading', () => {
    expect(page).toMatch(/handleQuickStatusUpdate\(confirm\.orderId, confirm\.newStatus, true\)/);
    expect(page).toMatch(/handleBulkStatusUpdate\(true\)/);
  });

  it('confirmation copy states the exact uncollected amount for single orders', () => {
    expect(page).toMatch(/No payment has been recorded for this order/);
    expect(page).toMatch(/unpaidConfirm\.total\.toFixed\(2\)/);
  });

  it('the bulk-update click wiring cannot smuggle a truthy event into skipUnpaidConfirm', () => {
    // onClick={handleBulkStatusUpdate} would pass the click event as the first
    // argument — truthy — silently disabling the gate. It must stay wrapped.
    expect(page).not.toMatch(/onClick=\{handleBulkStatusUpdate\}/);
    expect(page).toMatch(/onClick=\{\(\) => handleBulkStatusUpdate\(\)\}/);
  });
});
