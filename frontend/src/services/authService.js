import axios from 'axios';
import { isInfrastructureError, reportInfrastructureFailure } from './apiHealth';
import { clearCheckoutDraft } from '../utils/checkoutDraft.ts';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';
// Every auth mutation must distinguish infrastructure failure from real API
// errors: a down backend must never read as a credential/input problem
// (production-verified harm class, 2026-12-23).
const rethrowHonest = (error, fallbackMessage) => {
  if (isInfrastructureError(error)) {
    reportInfrastructureFailure(error);
    throw { message: "We can't reach the store right now — please try again in a few minutes.", infrastructure: true };
  }
  throw error.response?.data || { message: fallbackMessage };
};


// Create axios instance with base URL
const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

const clearAuthStorage = () => {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  clearCheckoutDraft();
};

// Exported for oracle tests: these two functions are the ONLY thing deciding
// whether the storefront sends a token — a regression either strands users in
// mysterious 401 loops (valid token rejected) or leaks dead tokens onto every
// request (expired accepted). Contracts pinned in __tests__/authService.test.ts.
export const parseJwtPayload = (token) => {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4 || 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
};

export const isTokenValid = (token) => {
  if (!token || typeof token !== 'string') return false;
  const payload = parseJwtPayload(token);
  if (!payload) return false;
  // If exp is present, enforce it. If missing, treat token as invalid for storefront auth.
  if (!payload.exp) return false;
  const now = Math.floor(Date.now() / 1000);
  return payload.exp > now;
};

// Add token to requests if it exists
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token && isTokenValid(token)) {
    config.headers.Authorization = `Bearer ${token}`;
  } else if (token) {
    clearAuthStorage();
    window.dispatchEvent(new Event('auth:changed'));
  }
  return config;
});

// Handle token expiration
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const hadToken = !!localStorage.getItem('token');
      clearAuthStorage();
      window.dispatchEvent(new Event('auth:changed'));
      if (hadToken && !window.location.pathname.startsWith('/login')) {
        window.location.href = '/login?expired=1';
      }
    }
    return Promise.reject(error);
  }
);

class AuthService {
  // Send a signup verification code to the email address
  async sendOTP(email) {
    try {
      const response = await api.post('/auth/send-otp', { email });
      return response.data;
    } catch (error) {
      rethrowHonest(error, 'Failed to send verification code');
    }
  }

  // Verify the signup code. The backend marks the email as verified, which
  // signup then requires.
  async verifyOTP(email, otp) {
    try {
      const response = await api.post('/auth/verify-otp', { email, otp });
      return response.data;
    } catch (error) {
      rethrowHonest(error, 'Verification failed');
    }
  }

  async resendOTP(email) {
    try {
      const response = await api.post('/auth/resend-otp', { email });
      return response.data;
    } catch (error) {
      rethrowHonest(error, 'Failed to resend verification code');
    }
  }

  // Register new user
  async signup(userData) {
    try {
      const response = await api.post('/auth/signup', userData);
      if (response.data.success) {
        localStorage.setItem('token', response.data.token);
        localStorage.setItem('user', JSON.stringify(response.data.data));
        window.dispatchEvent(new Event('auth:changed'));
      }
      return response.data;
    } catch (error) {
      rethrowHonest(error, 'Signup failed');
    }
  }

  // Login user
  async login(credentials, rememberMe = false) {
    try {
      const response = await api.post('/auth/login', credentials);
      if (response.data.success) {
        // Store token and user data
        localStorage.setItem('token', response.data.token);
        localStorage.setItem('user', JSON.stringify(response.data.data));

        // If remember me is checked, store a flag
        if (rememberMe) {
          localStorage.setItem('rememberMe', 'true');
          localStorage.setItem('rememberedEmail', credentials.email);
        } else {
          localStorage.removeItem('rememberMe');
          localStorage.removeItem('rememberedEmail');
        }

        window.dispatchEvent(new Event('auth:changed'));
      }
      return response.data;
    } catch (error) {
      // Infrastructure failures must never read as credential failures:
      // verified in production 2026-12-23 — a suspended backend produced the
      // identical 'Login failed' banner a wrong password produces, so
      // customers with correct credentials concluded their password was wrong.
      if (isInfrastructureError(error)) {
        reportInfrastructureFailure(error);
        throw {
          message: "We can't reach the store right now — please try again in a few minutes. This isn't a problem with your password.",
          infrastructure: true,
        };
      }
      throw error.response?.data || { message: 'Login failed' };
    }
  }

  // Forgot password
  async forgotPassword(email) {
    try {
      const response = await api.post('/auth/forgotPassword', { email });
      return response.data;
    } catch (error) {
      rethrowHonest(error, 'Forgot password request failed');
    }
  }

  // Reset password
  async resetPassword(token, passwordData) {
    try {
      const response = await api.patch(`/auth/resetPassword/${token}`, passwordData);
      if (response.data.success) {
        localStorage.setItem('token', response.data.token);
        localStorage.setItem('user', JSON.stringify(response.data.data));
        window.dispatchEvent(new Event('auth:changed'));
      }
      return response.data;
    } catch (error) {
      rethrowHonest(error, 'Password reset failed');
    }
  }

  // Get current user
  async getCurrentUser() {
    try {
      const response = await api.get('/auth/me');
      return response.data;
    } catch (error) {
      rethrowHonest(error, 'Failed to get user data');
    }
  }

  // Update user profile
  async updateProfile(userData) {
    try {
      const response = await api.patch('/auth/updateMe', userData);
      if (response.data.success) {
        localStorage.setItem('user', JSON.stringify(response.data.data));
        window.dispatchEvent(new Event('auth:changed'));
      }
      return response.data;
    } catch (error) {
      rethrowHonest(error, 'Profile update failed');
    }
  }

  // Update password
  async updatePassword(passwordData) {
    try {
      const response = await api.patch('/auth/updatePassword', passwordData);
      if (response.data.success) {
        localStorage.setItem('token', response.data.token);
        localStorage.setItem('user', JSON.stringify(response.data.data));
        window.dispatchEvent(new Event('auth:changed'));
      }
      return response.data;
    } catch (error) {
      rethrowHonest(error, 'Password update failed');
    }
  }

  // Logout
  logout() {
    // Best-effort server-side revocation. The request interceptor attaches the
    // current bearer token before storage is cleared; local logout still wins
    // even if the network is unavailable.
    api.post('/auth/logout').catch(() => {});
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    clearCheckoutDraft();
    // Clear remember me data on logout
    localStorage.removeItem('rememberMe');
    localStorage.removeItem('rememberedEmail');
    // Clear any per-user welcome flags
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith('welcomeShown:'))
        .forEach((k) => localStorage.removeItem(k));
    } catch {
      // Intentionally ignore: best-effort operation.
    }
  window.dispatchEvent(new Event('auth:changed'));
  if (!window.location.pathname.startsWith('/login')) {
    window.location.href = '/login';
  }
  }

  // Check if user is authenticated
  isAuthenticated() {
    const token = localStorage.getItem('token');
    if (!token) return false;
    if (!isTokenValid(token)) {
      clearAuthStorage();
      return false;
    }
    return true;
  }

  // Get current user from localStorage
  getCurrentUserFromStorage() {
    const user = localStorage.getItem('user');
    return user ? JSON.parse(user) : null;
  }

  // Get token from localStorage
  getToken() {
    const token = localStorage.getItem('token');
    if (!token || !isTokenValid(token)) {
      clearAuthStorage();
      return null;
    }
    return token;
  }

  // Check if remember me is enabled
  isRememberMeEnabled() {
    return localStorage.getItem('rememberMe') === 'true';
  }

  // Get remembered email
  getRememberedEmail() {
    return localStorage.getItem('rememberedEmail');
  }

  // Auto-login if remember me is enabled and token exists
  autoLogin() {
    const token = this.getToken();
    const rememberMe = this.isRememberMeEnabled();

    if (token && rememberMe) {
      // Token exists and remember me is enabled, user should be logged in
      return true;
    }

    return false;
  }
}

export default new AuthService();

