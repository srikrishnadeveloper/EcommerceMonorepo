import React from 'react';

// Printable invoice/packing-slip layout — rendered invisibly inside the
// order modal and revealed only to print media. Indian customers routinely
// expect an invoice copy in the package; before this the owner hand-wrote
// or skipped them entirely.
interface InvoiceProps {
  order: {
    _id: string;
    createdAt: string;
    items: Array<{ name: string; quantity: number; price: number; itemTotal?: number; selectedColor?: string; selectedSize?: string }>;
    subtotal?: number;
    shippingCost?: number;
    discountAmount?: number;
    couponCode?: string;
    total: number;
    paymentInfo?: { method?: string; status?: string };
    paymentStatus?: string;
    shippingAddress?: {
      fullName?: string; addressLine1?: string; addressLine2?: string;
      city?: string; state?: string; postalCode?: string; phone?: string;
    };
    guestEmail?: string;
    user?: { email?: string } | null;
  };
}

const fmt = (n?: number) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const InvoicePrintView: React.FC<InvoiceProps> = ({ order }) => {
  const addr = order.shippingAddress || {};
  const invoiceNo = `NN-${order._id.slice(-8).toUpperCase()}`;
  const date = new Date(order.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="invoice-print" style={{ display: 'none' }}>
      <div style={{ fontFamily: 'Arial, sans-serif', color: '#111', padding: '8px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '2px solid #111', paddingBottom: '12px' }}>
          <div>
            <div style={{ fontSize: '22px', fontWeight: 700 }}>NutriNuts</div>
            <div style={{ fontSize: '11px', color: '#555', marginTop: '2px' }}>Premium Dry Fruits &amp; Nuts</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '18px', fontWeight: 700 }}>INVOICE</div>
            <div style={{ fontSize: '12px' }}>{invoiceNo}</div>
            <div style={{ fontSize: '12px', color: '#555' }}>{date}</div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', margin: '14px 0', fontSize: '12px' }}>
          <div>
            <div style={{ fontWeight: 700, marginBottom: '4px' }}>Bill / Ship To</div>
            <div>{addr.fullName || 'Customer'}</div>
            <div>{addr.addressLine1}</div>
            {addr.addressLine2 ? <div>{addr.addressLine2}</div> : null}
            <div>{[addr.city, addr.state, addr.postalCode].filter(Boolean).join(', ')}</div>
            {addr.phone ? <div>Phone: {addr.phone}</div> : null}
            <div>{order.user?.email || order.guestEmail || ''}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontWeight: 700, marginBottom: '4px' }}>Payment</div>
            <div style={{ textTransform: 'capitalize' }}>{/* admin endpoints return raw orders — paymentMethod is nested under
              paymentInfo; the flattened top-level field only exists in the
              storefront tracking payload, so invoices printed '—' forever */}
            {order.paymentInfo?.method ? ({ manual_upi: 'UPI (manual transfer)', razorpay: 'Online (Razorpay)', cod: 'Cash on delivery' }[order.paymentInfo.method] || order.paymentInfo.method.replace(/_/g, ' ')) : '—'}</div>
            <div style={{ textTransform: 'capitalize' }}>{order.paymentStatus || ''}</div>
          </div>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #999', padding: '6px 4px' }}>Item</th>
              <th style={{ textAlign: 'center', borderBottom: '1px solid #999', padding: '6px 4px' }}>Qty</th>
              <th style={{ textAlign: 'right', borderBottom: '1px solid #999', padding: '6px 4px' }}>Price</th>
              <th style={{ textAlign: 'right', borderBottom: '1px solid #999', padding: '6px 4px' }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {(order.items || []).map((item, i) => (
              <tr key={i}>
                <td style={{ padding: '6px 4px', borderBottom: '1px solid #eee' }}>
                  {item.name}
                  {item.selectedColor || item.selectedSize ? (
                    <span style={{ color: '#777', fontSize: '11px' }}>
                      {' '}({[item.selectedColor, item.selectedSize].filter(Boolean).join(' / ')})
                    </span>
                  ) : null}
                </td>
                <td style={{ textAlign: 'center', padding: '6px 4px', borderBottom: '1px solid #eee' }}>{item.quantity}</td>
                <td style={{ textAlign: 'right', padding: '6px 4px', borderBottom: '1px solid #eee' }}>{fmt(item.price)}</td>
                <td style={{ textAlign: 'right', padding: '6px 4px', borderBottom: '1px solid #eee' }}>{fmt(item.itemTotal ?? item.price * item.quantity)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div style={{ marginTop: '12px', fontSize: '12px', width: '240px', marginLeft: 'auto' }}>
          {order.subtotal != null && (
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
              <span>Subtotal</span><span>{fmt(order.subtotal)}</span>
            </div>
          )}
          {order.discountAmount ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
              <span>Discount{order.couponCode ? ` (${order.couponCode})` : ''}</span><span>−{fmt(order.discountAmount)}</span>
            </div>
          ) : null}
          {order.shippingCost != null && (
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
              <span>Shipping</span><span>{order.shippingCost === 0 ? 'Free' : fmt(order.shippingCost)}</span>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderTop: '1px solid #111', fontWeight: 700, fontSize: '14px' }}>
            <span>Total</span><span>{fmt(order.total)}</span>
          </div>
        </div>

        <div style={{ marginTop: '28px', fontSize: '11px', color: '#555', borderTop: '1px solid #ddd', paddingTop: '8px' }}>
          Thank you for shopping with NutriNuts. For any issue with this order, contact us with your invoice number {invoiceNo}.
        </div>
      </div>
    </div>
  );
};

export default InvoicePrintView;
