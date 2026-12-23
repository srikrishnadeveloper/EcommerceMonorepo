import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// Pin for coupon editing (shipped 2026-12-23): before, admins had to
// delete+recreate coupons to change anything. The edit path must keep its
// wiring: frontend PATCHes /admin/coupons/:id through authFetch, backend
// mounts the PATCH route. A drift in either end silently restores
// delete+recreate as the only option.

const couponPage = readFileSync(join(__dirname, '..', '..', 'pages', 'CouponManagement.tsx'), 'utf8');
const backendRoutes = readFileSync(join(__dirname, '..', '..', '..', '..', 'backend', 'src', 'routes', 'couponRoutes.js'), 'utf8');

describe('coupon edit wiring', () => {
  it('frontend PATCHes the coupon id through authFetch', () => {
    expect(couponPage).toMatch(/authFetch\(editing \? `\/admin\/coupons\/\$\{editingId\}`/);
    expect(couponPage).toMatch(/method: editing \? 'PATCH' : 'POST'/);
  });

  it('backend mounts the PATCH /:id coupon route', () => {
    expect(backendRoutes).toMatch(/adminRouter\.patch\('\/:id'/);
  });

  it('edit populates the form instead of demanding re-entry', () => {
    expect(couponPage).toMatch(/startEdit/);
    expect(couponPage).toMatch(/setEditingId/);
  });
});
