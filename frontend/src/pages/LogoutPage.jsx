import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import authService from '../services/authService';
import LogoutConfirmation from '../components/LogoutConfirmation.tsx';
import { clearCheckoutDraft } from '../utils/checkoutDraft.ts';

const LogoutPage = () => {
  const [showConfirmation, setShowConfirmation] = useState(false);
  const navigate = useNavigate();
  const isLoggedIn = authService.isAuthenticated();

  const handleLogoutClick = () => {
    setShowConfirmation(true);
  };

  const handleLogoutConfirm = async () => {
    try {
      await authService.logout();
    } catch {
      // Even if the server call fails, local auth state must be cleared.
    }
    authService.clearLocalAuth?.();
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    clearCheckoutDraft();
    window.dispatchEvent(new Event('auth:changed'));
    setShowConfirmation(false);
    navigate('/');
  };

  return (
    <div className="nn-purchase-page min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-md nn-order-slip rounded-lg p-8 text-center">
        <h1 className="text-2xl font-black tracking-tight text-[#173326] mb-2">Logout</h1>
        <p className="text-gray-600 mb-6">
          {isLoggedIn ? 'Click the button below to securely log out of your account.' : 'You are not currently logged in.'}
        </p>
        {isLoggedIn ? (
          <button
            onClick={handleLogoutClick}
            className="w-full bg-[#173326] text-white py-3 rounded-md font-medium hover:bg-[#234c36] transition-colors"
          >
            Log out
          </button>
        ) : (
          <button
            onClick={() => navigate('/login')}
            className="inline-block bg-[#173326] text-white py-3 px-6 rounded-md font-medium hover:bg-[#234c36] transition-colors"
          >
            Sign in again
          </button>
        )}

        {/* Logout Confirmation Modal */}
        <LogoutConfirmation
          isOpen={showConfirmation}
          onClose={() => setShowConfirmation(false)}
          onConfirm={handleLogoutConfirm}
        />
      </div>
    </div>
  );
};

export default LogoutPage;


