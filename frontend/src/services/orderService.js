import axios from 'axios';
import { computeOrderEstimate } from '../utils/pricing';
import { clearCheckoutDraft } from '../utils/checkoutDraft.ts';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle token expiration
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const hadToken = !!localStorage.getItem('token');
      localStorage.removeItem('token');
      clearCheckoutDraft();
      localStorage.removeItem('user');
      if (hadToken && !window.location.pathname.startsWith('/login')) {
        window.location.href = '/login?expired=1';
      }
    }
    return Promise.reject(error);
  }
);

class OrderService {
  // Create order directly from product selection
  async createDirectOrder(orderData) {
    try {
      const response = await api.post('/orders/direct', orderData);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to create order' };
    }
  }
  // Create order from current cart
  async createOrderFromCart() {
    try {
      const response = await api.post('/orders');
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to create order from cart' };
    }
  }

  // Get user's orders
  async getMyOrders() {
    try {
      const response = await api.get('/orders');
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to get orders' };
    }
  }

  // Get specific order by ID
  async getOrderById(orderId) {
    try {
      const response = await api.get(`/orders/${orderId}`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to get order' };
    }
  }

  // Get order tracking information
  async getOrderTracking(orderId) {
    try {
      const response = await api.get(`/orders/${orderId}/tracking`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to get tracking information' };
    }
  }

  // Get guest order tracking using the capability token returned at checkout
  async getGuestOrderTracking(orderId, accessToken) {
    try {
      const response = await api.get(`/orders/guest/${orderId}/tracking`, {
        params: { accessToken }
      });
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to get guest tracking information' };
    }
  }

  // Create reorder from existing order
  async reorderFromOrder(orderId) {
    try {
      const response = await api.post(`/orders/${orderId}/reorder`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to create reorder' };
    }
  }

  // Get order statistics
  async getOrderStats() {
    try {
      const response = await api.get('/orders/stats/overview');
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to get order statistics' };
    }
  }

  // Cancel order (if pending)
  async cancelOrder(orderId) {
    try {
      const response = await api.patch(`/orders/${orderId}/cancel`);
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to cancel order' };
    }
  }

  // Guest cancellation — token-gated, mirrors the registered-user endpoint
  async cancelGuestOrder(orderId, accessToken) {
    try {
      const response = await api.post(`/orders/guest/${orderId}/cancel`, { accessToken });
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to cancel order' };
    }
  }

  async requestReturn(orderId, message) {
    try {
      const response = await api.post(`/orders/${orderId}/return`, { message });
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to submit return request' };
    }
  }

  async requestGuestReturn(orderId, accessToken, message) {
    try {
      const response = await api.post(`/orders/guest/${orderId}/return`, { accessToken, message });
      return response.data;
    } catch (error) {
      throw error.response?.data || { message: 'Failed to submit return request' };
    }
  }
  // Validate shipping address
  validateShippingAddress(address) {
    const errors = {};
    const requiredFields = {
      fullName: 'Full name',
      addressLine1: 'Address',
      city: 'City',
      state: 'State',
      postalCode: 'PIN code',
      phone: 'Phone number'
    };

    Object.entries(requiredFields).forEach(([field, label]) => {
      if (!address[field] || address[field].trim() === '') {
        errors[field] = `${label} is required`;
      }
    });

    // Validate phone number format (basic validation)
    if (address.phone && !/^\+?[\d\s()-]{10,}$/.test(address.phone.replace(/\s/g, ''))) {
      errors.phone = 'Please enter a valid phone number';
    }

    // Postal code: accept international formats (Indian PINs are 6 digits, UK
    // codes alphanumeric). Mirrors the server's POSTAL_PATTERN in
    // backend/src/controllers/orderController.js — the previous US-only ZIP
    // regex would have rejected every Indian customer's real PIN.
    if (address.postalCode && !/^[A-Za-z0-9][A-Za-z0-9\s-]{2,9}$/.test(address.postalCode.trim())) {
      errors.postalCode = 'Please enter a valid postal code';
    }

    return {
      isValid: Object.keys(errors).length === 0,
      errors
    };
  }

  // Calculate shipping cost — single source of truth is utils/pricing.ts;
  // this was the fourth hardcoded copy of the same constants.
  calculateShipping(subtotal) {
    return computeOrderEstimate(subtotal).estimatedShipping;
  }

  // Format price
  formatPrice(price) {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2
    }).format(price);
  }

  // Generate order summary for display
  generateOrderSummary(product, quantity, shippingCost) {
    const subtotal = product.price * quantity;
    const total = subtotal + shippingCost;

    return {
      product: {
        id: product._id || product.id,
        name: product.name,
        price: product.price,
        image: product.images?.[0],
        formattedPrice: this.formatPrice(product.price)
      },
      quantity,
      subtotal,
      shipping: shippingCost,
      total,
      formattedSubtotal: this.formatPrice(subtotal),
      formattedShipping: shippingCost === 0 ? 'FREE' : this.formatPrice(shippingCost),
      formattedTotal: this.formatPrice(total)
    };
  }
}

export default new OrderService();







