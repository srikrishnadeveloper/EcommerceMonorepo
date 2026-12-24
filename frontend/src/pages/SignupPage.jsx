import React, { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import authService from '../services/authService';

// Three-step signup: email → verification code → account details. The backend
// requires a verified OTP record before it accepts registration.
const SignupPage = () => {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    passwordConfirm: '',
  });
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
    setError('');
  };

  const inputClass = 'appearance-none block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm placeholder-gray-400 focus:outline-none focus:ring-[#173326] focus:border-[#173326]';
  const buttonClass = 'w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-[#173326] hover:bg-[#234c36] focus:outline-none disabled:opacity-50';

  const otpActionSubmittingRef = useRef(false);

  const sendCode = async (e) => {
    e.preventDefault();
    if (!formData.email) return;
    if (otpActionSubmittingRef.current) return;
    otpActionSubmittingRef.current = true;
    setLoading(true);
    setError('');
    try {
      await authService.sendOTP(formData.email);
      setSuccess(`Verification code sent to ${formData.email}. Check your inbox (and spam folder).`);
      setStep(2);
    } catch (err) {
      setError(err.message || 'Failed to send verification code');
    } finally {
      otpActionSubmittingRef.current = false;
      setLoading(false);
    }
  };

  const verifyCode = async (e) => {
    e.preventDefault();
    if (otpActionSubmittingRef.current) return;
    otpActionSubmittingRef.current = true;
    setLoading(true);
    setError('');
    try {
      await authService.verifyOTP(formData.email, otp.trim());
      setSuccess('Email verified! Now finish creating your account.');
      setStep(3);
    } catch (err) {
      setError(err.message || 'Verification failed');
    } finally {
      otpActionSubmittingRef.current = false;
      setLoading(false);
    }
  };

  const resendCode = async () => {
    if (otpActionSubmittingRef.current) return;
    otpActionSubmittingRef.current = true;
    setLoading(true);
    setError('');
    try {
      await authService.resendOTP(formData.email);
      setSuccess('A fresh code is on its way.');
    } catch (err) {
      setError(err.message || 'Failed to resend code');
    } finally {
      otpActionSubmittingRef.current = false;
      setLoading(false);
    }
  };

  const signupSubmittingRef = useRef(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    // Validation is synchronous — it belongs BEFORE the loading state and the
    // double-submit latch, so failure neither flashes a spinner nor strands
    // the latch.
    if (!formData.password || formData.password.length < 8) {
      setError('Password must be at least 8 characters long');
      return;
    }
    if (formData.password !== formData.passwordConfirm) {
      setError('Passwords do not match');
      return;
    }
    if (signupSubmittingRef.current) return;
    signupSubmittingRef.current = true;
    setLoading(true);
    setError('');

    try {
      const response = await authService.signup(formData);
      if (response.success) {
        setSuccess('Account created! Redirecting...');
        setTimeout(() => navigate('/'), 1000);
      }
    } catch (err) {
      setError(err.message || 'Signup failed');
    } finally {
      signupSubmittingRef.current = false;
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
        <h1 className="mt-4 text-center text-3xl font-black tracking-tight text-[#173326]">Create your account</h1>
        <p className="mt-2 text-center text-sm text-gray-600">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-[#8a5a2b] hover:text-[#6d4420]">Sign in</Link>
        </p>
        <div className="mt-4 flex justify-center gap-2">
          {[1, 2, 3].map((n) => (
            <span key={n} className={`h-1.5 w-10 rounded-full ${step >= n ? 'bg-[#173326]' : 'bg-[#d8c9ad]'}`} />
          ))}
        </div>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="nn-order-slip py-8 px-4 sm:rounded-lg sm:px-10">
          {error && (
            <div role="alert" className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded">{error}</div>
          )}
          {success && (
            <div className="mb-4 bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded">{success}</div>
          )}

          {step === 1 && (
            <form className="space-y-6" onSubmit={sendCode}>
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-gray-700">Email address</label>
                <div className="mt-1">
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={formData.email}
                    onChange={handleChange}
                    className={inputClass}
                  />
                </div>
                <p className="mt-2 text-xs text-gray-500">We'll email you a verification code before creating your account.</p>
              </div>
              <button type="submit" disabled={loading} className={buttonClass}>
                {loading ? 'Sending…' : 'Send verification code'}
              </button>
            </form>
          )}

          {step === 2 && (
            <form className="space-y-6" onSubmit={verifyCode}>
              <div>
                <label htmlFor="otp" className="block text-sm font-medium text-gray-700">Verification code</label>
                <div className="mt-1">
                  <input
                    id="otp"
                    name="otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    value={otp}
                    onChange={(e) => { setOtp(e.target.value); setError(''); }}
                    className={`${inputClass} tracking-widest text-center text-lg`}
                    placeholder="••••••"
                  />
                </div>
                <p className="mt-2 text-xs text-gray-500">Sent to {formData.email}</p>
              </div>
              <button type="submit" disabled={loading || !otp.trim()} className={buttonClass}>
                {loading ? 'Verifying…' : 'Verify email'}
              </button>
              <div className="flex items-center justify-between text-sm">
                <button type="button" onClick={() => { setStep(1); setOtp(''); setError(''); }} className="text-gray-500 hover:text-gray-700">
                  Change email
                </button>
                <button type="button" onClick={resendCode} disabled={loading} className="text-[#8a5a2b] hover:text-[#6d4420] disabled:opacity-50">
                  Resend code
                </button>
              </div>
            </form>
          )}

          {step === 3 && (
            <form className="space-y-6" onSubmit={handleSubmit}>
              <div>
                <label htmlFor="name" className="block text-sm font-medium text-gray-700">Name</label>
                <div className="mt-1">
                  <input
                    id="name"
                    name="name"
                    type="text"
                    required
                    value={formData.name}
                    onChange={handleChange}
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700">Email address</label>
                <div className="mt-1 px-3 py-2 bg-gray-50 border border-gray-200 rounded-md text-sm text-gray-600 flex items-center justify-between">
                  <span>{formData.email}</span>
                  <span className="text-xs text-green-600 font-medium">verified</span>
                </div>
              </div>

              <div>
                <label htmlFor="password" className="block text-sm font-medium text-gray-700">Password</label>
                <div className="mt-1">
                  <input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={formData.password}
                    onChange={handleChange}
                    className={inputClass}
                  />
                </div>
                <p className="mt-1 text-xs text-gray-500">At least 8 characters</p>
              </div>

              <div>
                <label htmlFor="passwordConfirm" className="block text-sm font-medium text-gray-700">Confirm password</label>
                <div className="mt-1">
                  <input
                    id="passwordConfirm"
                    name="passwordConfirm"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={formData.passwordConfirm}
                    onChange={handleChange}
                    className={inputClass}
                  />
                </div>
              </div>

              <button type="submit" disabled={loading} className={buttonClass}>
                {loading ? 'Creating account…' : 'Create account'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default SignupPage;
