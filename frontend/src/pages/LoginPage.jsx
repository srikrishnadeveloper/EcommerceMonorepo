import React, { useRef, useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import authService from '../services/authService';

const LoginPage = () => {
  const navigate = useNavigate();
  const [formData, setFormData] = useState({
    email: '',
    password: ''
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [sessionExpired] = useState(() => new URLSearchParams(window.location.search).get('expired') === '1');

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
    setError('');
  };

  // Check for auto-login on component mount
  useEffect(() => {
    if (authService.autoLogin()) {
      // User is already logged in with remember me, redirect to home
      navigate('/');
    } else {
      // Check if there's a remembered email
      const rememberedEmail = authService.getRememberedEmail();
      if (rememberedEmail) {
        setFormData(prev => ({ ...prev, email: rememberedEmail }));
        setRememberMe(true);
      }
    }
  }, [navigate]);

  const loginSubmittingRef = useRef(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    // Synchronous double-submit latch — see CheckoutPage for the rationale.
    if (loginSubmittingRef.current) return;
    loginSubmittingRef.current = true;
    setLoading(true);
    setError('');

    try {
      const response = await authService.login(formData, rememberMe);
      if (response.success) {
        setSuccess('Login successful! Redirecting...');
        setTimeout(() => {
          navigate('/');
        }, 1000);
      }
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      loginSubmittingRef.current = false;
      setLoading(false);
    }
  };

  const forgotSubmittingRef = useRef(false);

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    if (forgotSubmittingRef.current) return;
    forgotSubmittingRef.current = true;
    setLoading(true);
    setError('');

    try {
      const response = await authService.forgotPassword(forgotEmail);
      if (response.success) {
        setSuccess('Password reset link sent to your email!');
        setShowForgotPassword(false);
        setForgotEmail('');
      }
    } catch (err) {
      setError(err.message || 'Failed to send reset email');
    } finally {
      forgotSubmittingRef.current = false;
      setLoading(false);
    }
  };

  return (
    <div className="nn-purchase-page nn-auth-page min-h-screen flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="text-center mb-2">
          <Link to="/" className="inline-flex items-center gap-2 text-[#173326] no-underline" aria-label="NutriNuts home">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#173326] text-[#e8b84b] font-black text-lg">N</span>
            <span className="text-xl font-black tracking-tight">NutriNuts</span>
          </Link>
        </div>
        <h1 className="mt-4 text-center text-3xl font-black tracking-tight text-[#173326]">
          {showForgotPassword ? 'Reset Password' : 'Sign in to your account'}
        </h1>
        <p className="mt-2 text-center text-sm text-gray-600">
          {showForgotPassword ? (
            'Enter your email to receive a password reset link'
          ) : (
            <>
              Or{' '}
              <Link to="/signup" className="font-medium text-[#8a5a2b] hover:text-[#6d4420]">
                create a new account
              </Link>
            </>
          )}
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="nn-order-slip py-8 px-4 sm:rounded-lg sm:px-10">
          {sessionExpired && (
          <div className="mb-4 p-3 rounded bg-amber-50 border border-amber-200 text-amber-800 text-sm">
            Your session has expired. Please sign in again.
          </div>
        )}
        {error && (
            <div role="alert" className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded">
              {error}
            </div>
          )}
          
          {success && (
            <div className="mb-4 bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded">
              {success}
            </div>
          )}

          {!showForgotPassword ? (
            // Login Form
            <form className="space-y-6" onSubmit={handleSubmit}>
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-gray-700">
                  Email address
                </label>
                <div className="mt-1">
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={formData.email}
                    onChange={handleChange}
                    className="appearance-none block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm placeholder-gray-400 focus:outline-none focus:ring-[#173326] focus:border-[#173326]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="password" className="block text-sm font-medium text-gray-700">
                  Password
                </label>
                <div className="mt-1">
                  <input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={formData.password}
                    onChange={handleChange}
                    className="appearance-none block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm placeholder-gray-400 focus:outline-none focus:ring-[#173326] focus:border-[#173326]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center">
                  <input
                    id="remember-me"
                    name="remember-me"
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-4 w-4 text-[#173326] focus:ring-[#173326] border-gray-300 rounded"
                  />
                  <label htmlFor="remember-me" className="ml-2 block text-sm text-gray-900">
                    Remember me
                  </label>
                </div>
                <div className="text-sm">
                  <button
                    type="button"
                    onClick={() => setShowForgotPassword(true)}
                    className="font-medium text-[#8a5a2b] hover:text-[#6d4420]"
                  >
                    Forgot your password?
                  </button>
                </div>
              </div>

              <div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-[#173326] hover:bg-[#234c36] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#173326] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? 'Signing in...' : 'Sign in'}
                </button>
              </div>
            </form>
          ) : (
            // Forgot Password Form
            <form className="space-y-6" onSubmit={handleForgotPassword}>
              <div>
                <label htmlFor="forgotEmail" className="block text-sm font-medium text-gray-700">
                  Email address
                </label>
                <div className="mt-1">
                  <input
                    id="forgotEmail"
                    name="forgotEmail"
                    type="email"
                    autoComplete="email"
                    required
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    className="appearance-none block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm placeholder-gray-400 focus:outline-none focus:ring-[#173326] focus:border-[#173326]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setShowForgotPassword(false)}
                  className="text-sm font-medium text-gray-600 hover:text-gray-500"
                >
                  Back to login
                </button>
              </div>

              <div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-[#173326] hover:bg-[#234c36] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#173326] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? 'Sending...' : 'Send reset link'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default LoginPage;
