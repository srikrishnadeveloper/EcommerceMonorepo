import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '../components/ui/button';
import toast from 'react-hot-toast';
import { authFetch } from '../services/api';
import { Trash2, Plus, TicketPercent, Pencil } from 'lucide-react';

interface Coupon {
  _id: string;
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  minOrderAmount: number;
  maxDiscountAmount: number | null;
  usageLimit: number | null;
  perUserLimit: number;
  usageCount: number;
  expiresAt: string | null;
  active: boolean;
  description: string;
  redeemerCount?: number;
}

const emptyForm = {
  code: '',
  type: 'percent' as 'percent' | 'fixed',
  value: '',
  minOrderAmount: '',
  maxDiscountAmount: '',
  usageLimit: '',
  perUserLimit: '1',
  expiresAt: '',
  description: '',
};

const CouponManagement: React.FC = () => {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadCoupons = useCallback(async () => {
    try {
      setIsLoading(true);
      const response = await authFetch('/admin/coupons?limit=100');
      const data = await response.json();
      if (data.success) setCoupons(data.data || []);
      else toast.error(data.message || 'Failed to load coupons');
    } catch {
      toast.error('Failed to load coupons');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCoupons();
  }, [loadCoupons]);

  const handleSubmit = async () => {
    if (!form.code.trim() || !form.value) {
      toast.error('Code and value are required');
      return;
    }
    setSubmitting(true);
    try {
      const body: Record<string, unknown> = {
        code: form.code.trim(),
        type: form.type,
        value: Number(form.value),
        perUserLimit: Number(form.perUserLimit) || 1,
      };
      if (form.minOrderAmount) body.minOrderAmount = Number(form.minOrderAmount);
      if (form.maxDiscountAmount) body.maxDiscountAmount = Number(form.maxDiscountAmount);
      if (form.usageLimit) body.usageLimit = Number(form.usageLimit);
      if (form.expiresAt) body.expiresAt = new Date(form.expiresAt).toISOString();
      if (form.description) body.description = form.description;

      const editing = editingId !== null;
      const response = await authFetch(editing ? `/admin/coupons/${editingId}` : '/admin/coupons', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!data.success) {
        toast.error(data.message || `Failed to ${editing ? 'update' : 'create'} coupon`);
        return;
      }
      toast.success(editing ? `Coupon ${data.data.code} updated` : `Coupon ${data.data.code} created`);
      setForm(emptyForm);
      setEditingId(null);
      setShowForm(false);
      loadCoupons();
    } catch {
      toast.error(`Failed to ${editingId !== null ? 'update' : 'create'} coupon`);
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (coupon: Coupon) => {
    setEditingId(coupon._id);
    setForm({
      code: coupon.code,
      type: coupon.type,
      value: String(coupon.value),
      minOrderAmount: coupon.minOrderAmount ? String(coupon.minOrderAmount) : '',
      maxDiscountAmount: coupon.maxDiscountAmount ? String(coupon.maxDiscountAmount) : '',
      usageLimit: coupon.usageLimit ? String(coupon.usageLimit) : '',
      perUserLimit: String(coupon.perUserLimit || 1),
      // datetime-local wants a local ISO-ish minute-precision string, not the
      // UTC instant — or the picker shows the wrong wall-clock time.
      expiresAt: coupon.expiresAt
        ? new Date(new Date(coupon.expiresAt).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)
        : '',
      description: coupon.description || '',
    });
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setForm(emptyForm);
  };

  const toggleActive = async (coupon: Coupon) => {
    try {
      const response = await authFetch(`/admin/coupons/${coupon._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !coupon.active }),
      });
      const data = await response.json();
      if (data.success) {
        toast.success(`Coupon ${data.data.active ? 'activated' : 'deactivated'}`);
        loadCoupons();
      } else {
        toast.error(data.message || 'Failed to update coupon');
      }
    } catch {
      toast.error('Failed to update coupon');
    }
  };

  const deleteCoupon = async (coupon: Coupon) => {
    if (!window.confirm(`Delete coupon ${coupon.code}? This cannot be undone.`)) return;
    try {
      const response = await authFetch(`/admin/coupons/${coupon._id}`, { method: 'DELETE' });
      const data = await response.json();
      if (data.success) {
        toast.success('Coupon deleted');
        loadCoupons();
      } else {
        toast.error(data.message || 'Failed to delete coupon');
      }
    } catch {
      toast.error('Failed to delete coupon');
    }
  };

  const inputCls = 'w-full px-3 py-2 bg-background border border-border rounded-lg text-sm text-foreground';
  const labelCls = 'block text-xs text-muted-foreground mb-1';

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <TicketPercent className="h-6 w-6 text-foreground" />
          <h2 className="text-xl font-semibold text-foreground">Coupons</h2>
        </div>
        <Button onClick={() => { if (showForm) { closeForm(); } else { setEditingId(null); setForm(emptyForm); setShowForm(true); } }}>
          <Plus className="h-4 w-4 mr-2" /> New Coupon
        </Button>
      </div>

      {showForm && (
        <div className="bg-card border border-border rounded-lg p-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="form-code" className={labelCls}>Code *</label>
              <input id="form-code" className={inputCls} value={form.code} maxLength={40}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="WELCOME10" />
            </div>
            <div>
              <label htmlFor="form-type" className={labelCls}>Type *</label>
              <select id="form-type" className={inputCls} value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value as 'percent' | 'fixed' })}>
                <option value="percent">Percent off</option>
                <option value="fixed">Fixed amount off</option>
              </select>
            </div>
            <div>
              <label htmlFor="form-value" className={labelCls}>{form.type === 'percent' ? 'Percent (1-100) *' : 'Amount (₹) *'}</label>
              <input id="form-value" className={inputCls} type="number" min="0" value={form.value}
                onChange={(e) => setForm({ ...form, value: e.target.value })} placeholder={form.type === 'percent' ? '10' : '100'} />
            </div>
            <div>
              <label htmlFor="form-minOrderAmount" className={labelCls}>Min order (₹)</label>
              <input id="form-minOrderAmount" className={inputCls} type="number" min="0" value={form.minOrderAmount}
                onChange={(e) => setForm({ ...form, minOrderAmount: e.target.value })} placeholder="0" />
            </div>
            {form.type === 'percent' && (
              <div>
                <label htmlFor="form-maxDiscountAmount" className={labelCls}>Max discount (₹)</label>
                <input id="form-maxDiscountAmount" className={inputCls} type="number" min="0" value={form.maxDiscountAmount}
                  onChange={(e) => setForm({ ...form, maxDiscountAmount: e.target.value })} placeholder="No cap" />
              </div>
            )}
            <div>
              <label htmlFor="form-usageLimit" className={labelCls}>Total usage limit</label>
              <input id="form-usageLimit" className={inputCls} type="number" min="1" value={form.usageLimit}
                onChange={(e) => setForm({ ...form, usageLimit: e.target.value })} placeholder="Unlimited" />
            </div>
            <div>
              <label htmlFor="form-perUserLimit" className={labelCls}>Per-user limit</label>
              <input id="form-perUserLimit" className={inputCls} type="number" min="1" value={form.perUserLimit}
                onChange={(e) => setForm({ ...form, perUserLimit: e.target.value })} />
            </div>
            <div>
              <label htmlFor="form-expiresAt" className={labelCls}>Expires at</label>
              <input id="form-expiresAt" className={inputCls} type="datetime-local" value={form.expiresAt}
                onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
            </div>
            <div>
              <label htmlFor="form-description" className={labelCls}>Description</label>
              <input id="form-description" className={inputCls} value={form.description} maxLength={200}
                onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Optional note" />
            </div>
          </div>
          <div className="flex space-x-3">
            <Button onClick={handleSubmit} disabled={submitting}>
              {submitting ? (editingId ? 'Saving…' : 'Creating…') : (editingId ? 'Save Changes' : 'Create Coupon')}
            </Button>
            <Button variant="outline" onClick={closeForm}>Cancel</Button>
          </div>
        </div>
      )}

      <div className="bg-card border border-border rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              {['Code', 'Discount', 'Usage', 'Min order', 'Expires', 'Status', 'Actions'].map((h) => (
                <th key={h} className="text-left px-4 py-3 text-muted-foreground font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">Loading…</td></tr>
            ) : coupons.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">No coupons yet</td></tr>
            ) : coupons.map((coupon) => (
              <tr key={coupon._id} className="border-t border-border">
                <td className="px-4 py-3 font-mono font-medium text-foreground">{coupon.code}</td>
                <td className="px-4 py-3 text-foreground">
                  {coupon.type === 'percent' ? `${coupon.value}%` : `₹${coupon.value}`}
                  {coupon.type === 'percent' && coupon.maxDiscountAmount ? ` (max ₹${coupon.maxDiscountAmount})` : ''}
                </td>
                <td className="px-4 py-3 text-muted-foreground">
                  {coupon.usageCount}{coupon.usageLimit ? ` / ${coupon.usageLimit}` : ''}
                  {coupon.redeemerCount ? ` · ${coupon.redeemerCount} users` : ''}
                </td>
                <td className="px-4 py-3 text-muted-foreground">{coupon.minOrderAmount ? `₹${coupon.minOrderAmount}` : '—'}</td>
                <td className="px-4 py-3 text-muted-foreground">
                  {coupon.expiresAt ? new Date(coupon.expiresAt).toLocaleDateString() : 'Never'}
                </td>
                <td className="px-4 py-3">
                  <button onClick={() => toggleActive(coupon)}
                    className={`text-xs px-2 py-1 rounded-full ${coupon.active ? 'bg-green-400/10 text-green-400' : 'bg-gray-400/10 text-gray-400'}`}>
                    {coupon.active ? 'Active' : 'Inactive'}
                  </button>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center space-x-2">
                    <button onClick={() => startEdit(coupon)} className="text-muted-foreground hover:text-foreground" aria-label={`Edit coupon ${coupon.code}`}>
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button onClick={() => deleteCoupon(coupon)} className="text-red-400 hover:text-red-300" aria-label={`Delete coupon ${coupon.code}`}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default CouponManagement;
