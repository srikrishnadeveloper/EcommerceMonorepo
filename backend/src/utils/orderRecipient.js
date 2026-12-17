// Canonical customer-recipient resolution for order notifications.
// Guest orders have no linked user account; without this fallback every
// notification keyed on order.user.email silently skips exactly the customers
// who most need email — they have no account page to check instead.
const orderRecipient = (order) => {
  if (order.user?.email) return order.user;
  const email = order.guestEmail || order.guestInfo?.email;
  if (!email) return null;
  return {
    email,
    name: order.guestName || order.guestInfo?.name || order.shippingAddress?.fullName || 'Customer',
  };
};

module.exports = { orderRecipient };
