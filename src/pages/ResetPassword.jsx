import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertTriangle,
  Mail,
  ArrowRight,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { validateNewPasswordInput } from '../utils/authRecovery';
import ThemeToggle from '../components/ThemeToggle';
import logoImg from '../assets/logo.jpg';
import './SignIn.css';

export default function ResetPassword() {
  const {
    isLoadingSession,
    isAuthenticated,
    isPasswordRecovery,
    recoveryUrlError,
    completePasswordRecovery,
    resetPassword,
    clearRecoveryError,
  } = useAuth();
  const navigate = useNavigate();

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [updateSuccess, setUpdateSuccess] = useState(false);

  // Resend recovery link state (for expired or invalid tokens)
  const [retryEmail, setRetryEmail] = useState('');
  const [isResending, setIsResending] = useState(false);
  const [resendError, setResendError] = useState('');
  const [resendSuccess, setResendSuccess] = useState(false);

  const hasValidRecoverySession =
    !recoveryUrlError && (isPasswordRecovery || isAuthenticated);

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    if (isUpdating) return;
    setErrorMsg('');

    const validation = validateNewPasswordInput(newPassword, confirmPassword);
    if (!validation.valid) {
      setErrorMsg(validation.error);
      return;
    }

    setIsUpdating(true);
    try {
      const result = await completePasswordRecovery(newPassword, confirmPassword);
      if (result?.success) {
        setNewPassword('');
        setConfirmPassword('');
        setUpdateSuccess(true);
      } else {
        setErrorMsg(
          result?.error || 'Could not update your password. Please request a new recovery link.'
        );
      }
    } catch (err) {
      setErrorMsg(
        err?.message || 'An unexpected error occurred while updating your password.'
      );
    } finally {
      setIsUpdating(false);
    }
  };

  const handleRequestNewLink = async (e) => {
    e.preventDefault();
    if (isResending) return;
    const cleanEmail = (retryEmail || '').trim();
    if (!cleanEmail || !/\S+@\S+\.\S+/.test(cleanEmail)) {
      setResendError('Please enter a valid email address.');
      return;
    }

    setResendError('');
    setIsResending(true);
    try {
      const result = await resetPassword(cleanEmail);
      if (result?.success) {
        setResendSuccess(true);
        setResendError('');
      } else {
        setResendSuccess(false);
        setResendError(
          result?.error || 'Unable to send recovery email. Please try again shortly.'
        );
      }
    } catch (err) {
      setResendSuccess(false);
      setResendError(err?.message || 'Failed to send recovery email.');
    } finally {
      setIsResending(false);
    }
  };

  const activeLinkError =
    recoveryUrlError?.message ||
    'Your password recovery link is missing, invalid, or has expired. Please request a new recovery email below.';

  return (
    <div className="auth-page">
      <div className="auth-theme-toggle-bar">
        <ThemeToggle />
      </div>

      <div className="auth-container">
        <div className="auth-header">
          <Link to="/" className="auth-brand" onClick={clearRecoveryError}>
            <img src={logoImg} alt="HOTEL XPERIENCE" className="auth-brand__img" />
            <span className="auth-brand__name">HOTEL XPERIENCE</span>
          </Link>
          <span className="eyebrow" style={{ marginTop: '12px' }}>
            ACCOUNT SECURITY
          </span>
          <h1 className="auth-title">
            {updateSuccess
              ? 'Password Updated'
              : hasValidRecoverySession
              ? 'Set Your New Password'
              : 'Recovery Link Unavailable'}
          </h1>
          <p className="auth-subtitle">
            {updateSuccess
              ? 'Your HOTEL XPERIENCE password has been updated securely.'
              : hasValidRecoverySession
              ? 'Choose a strong password of at least 6 characters for your account.'
              : 'Request a fresh password recovery email to continue securely.'}
          </p>
        </div>

        <div className="auth-card">
          {isLoadingSession ? (
            <div className="auth-notice-card">
              <p className="auth-notice-text" style={{ marginBottom: 0 }}>
                Verifying your password recovery link…
              </p>
            </div>
          ) : updateSuccess ? (
            <div className="auth-success-state">
              <div className="auth-success-icon">
                <CheckCircle2 size={44} />
              </div>
              <h3>Password Reset Complete</h3>
              <p>
                Your password has been changed successfully. Please sign in with your new credentials.
              </p>
              <button
                type="button"
                className="btn btn-primary auth-submit-btn"
                style={{ marginTop: '20px' }}
                onClick={() => navigate('/signin', { replace: true })}
              >
                Continue to Sign In
                <ArrowRight size={14} />
              </button>
            </div>
          ) : hasValidRecoverySession ? (
            <>
              {errorMsg && (
                <div className="auth-error-banner" role="alert">
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                    <span>{errorMsg}</span>
                  </div>
                </div>
              )}

              <form onSubmit={handlePasswordSubmit} className="auth-form" noValidate>
                <div className="auth-field">
                  <label className="auth-label" htmlFor="reset-new-password">
                    New Password
                  </label>
                  <div className="auth-input-wrap">
                    <Lock size={16} className="auth-input-icon" />
                    <input
                      id="reset-new-password"
                      type={showNewPassword ? 'text' : 'password'}
                      className="auth-input"
                      placeholder="At least 6 characters"
                      value={newPassword}
                      onChange={(e) => {
                        setNewPassword(e.target.value);
                        if (errorMsg) setErrorMsg('');
                      }}
                      autoComplete="new-password"
                      minLength={6}
                      required
                    />
                    <button
                      type="button"
                      className="auth-eye-btn"
                      onClick={() => setShowNewPassword((v) => !v)}
                      aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    >
                      {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <div className="auth-field">
                  <label className="auth-label" htmlFor="reset-confirm-password">
                    Confirm New Password
                  </label>
                  <div className="auth-input-wrap">
                    <Lock size={16} className="auth-input-icon" />
                    <input
                      id="reset-confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      className="auth-input"
                      placeholder="Re-enter your new password"
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        if (errorMsg) setErrorMsg('');
                      }}
                      autoComplete="new-password"
                      minLength={6}
                      required
                    />
                    <button
                      type="button"
                      className="auth-eye-btn"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                    >
                      {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  className="btn btn-primary auth-submit-btn"
                  disabled={isUpdating}
                >
                  {isUpdating ? (
                    'Updating Password…'
                  ) : (
                    <>
                      Update Password
                      <ArrowRight size={14} />
                    </>
                  )}
                </button>
              </form>
            </>
          ) : resendSuccess ? (
            <div className="auth-success-state">
              <div className="auth-success-icon">
                <CheckCircle2 size={44} />
              </div>
              <h3>Recovery Email Dispatched</h3>
              <p>
                Password instructions have been sent to <strong>{retryEmail}</strong>. Please open the newest link in your inbox or spam folder.
              </p>
              <button
                type="button"
                className="btn btn-primary auth-submit-btn"
                style={{ marginTop: '20px' }}
                onClick={() => {
                  clearRecoveryError();
                  navigate('/signin', { replace: true });
                }}
              >
                Back to Sign In
                <ArrowRight size={14} />
              </button>
            </div>
          ) : (
            <>
              <div className="auth-error-banner" role="alert">
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span>{activeLinkError}</span>
                </div>
              </div>

              <form onSubmit={handleRequestNewLink} className="auth-form" noValidate>
                {resendError && (
                  <div className="auth-error-banner" role="alert">
                    {resendError}
                  </div>
                )}

                <div className="auth-field">
                  <label className="auth-label" htmlFor="reset-retry-email">
                    Registered Email Address
                  </label>
                  <div className="auth-input-wrap">
                    <Mail size={16} className="auth-input-icon" />
                    <input
                      id="reset-retry-email"
                      type="email"
                      className="auth-input"
                      placeholder="name@example.com"
                      value={retryEmail}
                      onChange={(e) => {
                        setRetryEmail(e.target.value);
                        if (resendError) setResendError('');
                      }}
                      autoComplete="email"
                      required
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="btn btn-primary auth-submit-btn"
                  disabled={isResending}
                >
                  {isResending ? (
                    'Sending Recovery Link…'
                  ) : (
                    <>
                      Request New Recovery Link
                      <ArrowRight size={14} />
                    </>
                  )}
                </button>
              </form>

              <div className="auth-toggle-footer">
                <p>
                  Remembered your password?{' '}
                  <Link
                    to="/signin"
                    className="auth-switch-link"
                    onClick={clearRecoveryError}
                  >
                    Return to Sign In
                  </Link>
                </p>
              </div>
            </>
          )}
        </div>

        <div className="auth-footer-badge">
          <ShieldCheck size={14} />
          <span>Encrypted with 256-bit SSL · HOTEL XPERIENCE Hospitality Network</span>
        </div>
      </div>
    </div>
  );
}
