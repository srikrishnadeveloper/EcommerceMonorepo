import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';

// Landing page for the footer "Track Order" link. Two audiences arrive here:
// signed-in shoppers (their orders live in Order History) and guests, whose
// only tracking capability is the tokenized link in their confirmation email.
// Guests who lost that email can request a fresh link — the backend validates
// the email + order number pair, rotates the access token, and emails the new
// link. The response is deliberately uniform so this form cannot be used to
// probe which emails have ordered.
const OrderTrackingLookupPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [orderId, setOrderId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const isAuthenticated = !!localStorage.getItem('token');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !orderId.trim()) {
      setError('Enter both your email and order number');
      return;
    }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await fetch('/api/orders/guest/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), orderId: orderId.trim().replace(/^#/, '') }),
      });
      if (res.status === 429) {
        setError('Too many attempts — please try again in an hour');
        return;
      }
      // Uniform response regardless of match: always show the same confirmation.
      setSent(true);
    } catch {
      setError('Could not reach the server — please try again');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[70vh] bg-gray-50 px-4 py-12" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
      <div className="max-w-md mx-auto">
        <h1 className="text-2xl font-bold text-gray-900 mb-2 text-center">Track your order</h1>

        {isAuthenticated && (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 mb-6">
            <p className="text-sm text-gray-600 mb-3">You're signed in — all your orders live in one place.</p>
            <Link
              to="/orders"
              className="block w-full text-center bg-black text-white rounded-lg py-2.5 text-sm font-medium hover:bg-gray-800 transition-colors"
            >
              Go to Order History
            </Link>
          </div>
        )}

        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
          {sent ? (
            <div className="text-center py-4">
              <div className="text-4xl mb-3">📬</div>
              <h2 className="text-lg font-semibold text-gray-900 mb-2">Check your inbox</h2>
              <p className="text-sm text-gray-600">
                If an order matches that email and order number, a fresh tracking link is on its way.
                The link in any older email will no longer work.
              </p>
            </div>
          ) : (
            <>
              <p className="text-sm text-gray-600 mb-4">
                Ordered as a guest? Enter the email you ordered with and your order number
                (the <span className="font-mono">#xxxxxxxx</span> from your confirmation email) and we'll send you a fresh tracking link.
              </p>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label htmlFor="track-email" className="block text-xs font-medium text-gray-700 mb-1">Email address</label>
                  <input
                    id="track-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#173326]/40"
                    placeholder="you@example.com"
                  />
                </div>
                <div>
                  <label htmlFor="track-order" className="block text-xs font-medium text-gray-700 mb-1">Order number</label>
                  <input
                    id="track-order"
                    type="text"
                    value={orderId}
                    onChange={(e) => setOrderId(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#173326]/40"
                    placeholder="#a1b2c3d4"
                  />
                </div>
                {error && <p className="text-sm text-red-600">{error}</p>}
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-black text-white rounded-lg py-2.5 text-sm font-medium hover:bg-gray-800 transition-colors disabled:opacity-50"
                >
                  {submitting ? 'Sending…' : 'Email me a tracking link'}
                </button>
              </form>
            </>
          )}
        </div>

        <p className="text-xs text-gray-500 text-center mt-4">
          Already have your tracking link? Open it directly — no need for this form.
        </p>
      </div>
    </div>
  );
};

export default OrderTrackingLookupPage;
