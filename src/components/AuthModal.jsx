import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  KeyRound, Mail, Lock, Eye, EyeOff, User, 
  ArrowRight, CheckCircle2, ShieldCheck, X,
  Building2, Phone, Clock, AlertCircle, ArrowLeftRight
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabaseClient';
import logoImg from '../assets/logo.jpg';
import './AuthModal.css';

export default function AuthModal() {
  const { 
    isAuthOpen, 
    authMode, 
    closeAuth, 
    setAuthMode, 
    selectedAccountType, 
    setSelectedAccountType, 
    signIn, 
    register, 
    resetPassword,
    signOut,
  } = useAuth();
  
  const navigate = useNavigate();

  // Mode: 'signin', 'signup', or 'forgot'
  // Account Type: 'customer' or 'hotel_manager'
  const [accountType, setAccountType] = useState(selectedAccountType || 'customer');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Form inputs
  const [fullName, setFullName] = useState('');
  const [hotelName, setHotelName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [forgotEmail, setForgotEmail] = useState('');

  // UI status states
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [authSuccess, setAuthSuccess] = useState(false);
  const [forgotSuccess, setForgotSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [suggestedType, setSuggestedType] = useState(null);
  const [emailVerificationPending, setEmailVerificationPending] = useState(null);
  const [managerApprovalPending, setManagerApprovalPending] = useState(null);
  const [successUser, setSuccessUser] = useState(null);

  // Synchronize internal accountType when AuthContext changes
  useEffect(() => {
    if (selectedAccountType) {
      setAccountType(selectedAccountType);
    }
  }, [selectedAccountType]);

  // Prevent background scrolling when modal is active
  useEffect(() => {
    if (isAuthOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isAuthOpen]);

  // Handle Escape key to close
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isAuthOpen) closeAuth();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAuthOpen, closeAuth]);

  // Reset form when modal opens or closes
  useEffect(() => {
    if (!isAuthOpen) {
      setErrorMsg('');
      setSuggestedType(null);
      setAuthSuccess(false);
      setForgotSuccess(false);
      setEmailVerificationPending(null);
      setManagerApprovalPending(null);
      setIsLoading(false);
      setSuccessUser(null);
      setEmail('');
      setPassword('');
      setFullName('');
      setHotelName('');
      setPhone('');
      setConfirmPassword('');
    }
  }, [isAuthOpen]);

  if (!isAuthOpen) return null;

  const handleAccountTypeChange = (type) => {
    setAccountType(type);
    if (setSelectedAccountType) setSelectedAccountType(type);
    setErrorMsg('');
    setSuggestedType(null);
    setEmailVerificationPending(null);
    setManagerApprovalPending(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isLoading || isGoogleLoading) return;
    setErrorMsg('');
    setSuggestedType(null);

    const cleanEmail = email.trim();
    const cleanPassword = password.trim();

    if (authMode === 'signup') {
      if (!fullName.trim()) { setErrorMsg('Please enter your full name'); return; }
      if (accountType === 'hotel_manager' && !hotelName.trim()) { 
        setErrorMsg('Please enter your hotel or property name'); 
        return; 
      }
      if (accountType === 'hotel_manager' && !phone.trim()) {
        setErrorMsg('Please enter a phone number so our team can reach you');
        return; 
      }
      if (!cleanEmail || !/\S+@\S+\.\S+/.test(cleanEmail)) { 
        setErrorMsg('Please enter a valid email address'); 
        return; 
      }
      if (!cleanPassword || cleanPassword.length < 6) { 
        setErrorMsg('Password must be at least 6 characters long'); 
        return; 
      }
      if (cleanPassword !== confirmPassword.trim()) { 
        setErrorMsg('Passwords do not match'); 
        return; 
      }
    } else if (authMode === 'signin') {
      if (!cleanEmail || !/\S+@\S+\.\S+/.test(cleanEmail)) { 
        setErrorMsg('Please enter a valid email address'); 
        return; 
      }
      if (!cleanPassword) { 
        setErrorMsg('Please enter your password'); 
        return; 
      }
    }

    setIsLoading(true);
    try {
      if (authMode === 'signin') {
        const result = await signIn(cleanEmail, cleanPassword, accountType);

        if (!result.success) {
          setErrorMsg(result.error);
          if (result.suggestedAccountType) {
            setSuggestedType(result.suggestedAccountType);
          }
          return;
        }

        // Genuine authenticated session verified
        setSuccessUser(result.user);
        setAuthSuccess(true);
        setTimeout(() => {
          closeAuth();
          setAuthSuccess(false);
          navigate(result.redirectTo || '/');
        }, 1200);
      } else {
        // Registration Flow
        const result = await register({
          fullName,
          hotelName,
          phone,
          email: cleanEmail,
          password: cleanPassword,
          accountType,
        });

        if (!result.success) {
          setErrorMsg(result.error);
          return;
        }

        if (result.requiresEmailConfirmation) {
          setEmailVerificationPending({
            email: cleanEmail,
            accountType,
          });
          return;
        }

        if (result.isPendingApproval) {
          setManagerApprovalPending({
            hotelName: result.hotelName || hotelName,
          });
          return;
        }

        // Customer immediately signed in (when email confirmation is disabled)
        setSuccessUser(result.user);
        setAuthSuccess(true);
        setTimeout(() => {
          closeAuth();
          setAuthSuccess(false);
          navigate(result.redirectTo || '/dashboard');
        }, 1200);
      }
    } catch (err) {
      setErrorMsg(err.message || 'An unexpected authentication error occurred.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleForgotSubmit = async (e) => {
    e.preventDefault();
    if (isLoading || isGoogleLoading) return;
    const cleanEmail = (forgotEmail || '').trim();
    if (!cleanEmail || !/\S+@\S+\.\S+/.test(cleanEmail)) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    setErrorMsg('');
    setIsLoading(true);
    try {
      if (typeof resetPassword === 'function') {
        const result = await resetPassword(cleanEmail);
        if (result && result.success) {
          setForgotSuccess(true);
          setErrorMsg('');
        } else {
          setForgotSuccess(false);
          setErrorMsg(result?.error || 'Failed to send recovery link. Please try again.');
        }
      } else {
        setForgotSuccess(false);
        setErrorMsg('Password recovery service is temporarily unavailable.');
      }
    } catch (err) {
      setForgotSuccess(false);
      setErrorMsg(err.message || 'Failed to send recovery link.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (isLoading || isGoogleLoading) return;
    setIsLoading(true);
    setIsGoogleLoading(true);
    setErrorMsg('');
    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          skipBrowserRedirect: true,
        },
      });

      if (error) {
        setErrorMsg(error.message || 'Google sign in could not be initiated.');
        return;
      }

      if (data?.url) {
        // Pre-check if Google provider is enabled in Supabase project
        try {
          const testRes = await fetch(data.url);
          if (!testRes.ok) {
            const errData = await testRes.json().catch(() => null);
            if (testRes.status === 400 && errData?.msg?.toLowerCase().includes('provider is not enabled')) {
              setErrorMsg(
                'Google Sign-In is not currently enabled in this Supabase project. Please configure Google OAuth in your Supabase Dashboard (Authentication → Providers → Google) or sign in with your email and password.'
              );
              return;
            }
          }
        } catch {
          // If precheck network fails or CORS blocks, fall through to redirect
        }

        window.location.assign(data.url);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Google authentication error.');
    } finally {
      setIsLoading(false);
      setIsGoogleLoading(false);
    }
  };

  return (
    <div 
      className="auth-modal-overlay" 
      onClick={closeAuth}
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div 
        className="auth-modal-card" 
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button 
          className="auth-modal-close" 
          onClick={closeAuth}
          aria-label="Close modal"
        >
          <X size={18} />
        </button>

        {/* Modal Brand Header */}
        <div className="auth-modal-header">
          <div className="auth-modal-brand">
            <img src={logoImg} alt="HOTEL XPERIENCE" className="auth-modal-brand__img" />
            <span className="auth-modal-brand__name">HOTEL XPERIENCE</span>
          </div>

          <h2 id="auth-modal-title" className="auth-modal-title">
            {authMode === 'forgot'
              ? 'Reset Password'
              : emailVerificationPending
              ? 'Verify Your Email'
              : managerApprovalPending
              ? 'Approval Pending'
              : authMode === 'signin'
              ? (accountType === 'hotel_manager' ? 'Hotel Manager Sign In' : 'Customer Sign In')
              : (accountType === 'hotel_manager' ? 'Register Hotel Manager' : 'Create Customer Account')}
          </h2>

          <p className="auth-modal-subtitle">
            {authMode === 'forgot'
              ? 'Enter your registered email to receive a secure recovery link.'
              : emailVerificationPending
              ? 'We have sent an activation link to complete your account registration.'
              : managerApprovalPending
              ? 'Your manager application is registered and awaiting administrator review.'
              : authMode === 'signin'
              ? (accountType === 'hotel_manager' 
                  ? 'Access your hotel dashboard, live room inventory, and guest reservations.'
                  : 'Sign in to access your bookings, saved stays, and guest desk.')
              : (accountType === 'hotel_manager'
                  ? 'Join as an authorized hotelier to list and manage accommodations across Abraka.'
                  : 'Join HOTEL XPERIENCE to book verified, curated stays across Abraka.')}
          </p>
        </div>

        {/* Account Type Selector (Only on main sign in / register forms) */}
        {authMode !== 'forgot' && !authSuccess && !emailVerificationPending && !managerApprovalPending && (
          <div className="auth-modal-account-types">
            <button
              type="button"
              className={`auth-modal-account-btn ${accountType === 'customer' ? 'auth-modal-account-btn--active' : ''}`}
              onClick={() => handleAccountTypeChange('customer')}
            >
              <div className="auth-modal-account-btn__header">
                <User size={16} />
                <span>Customer</span>
              </div>
              <span className="auth-modal-account-btn__desc">Book stays & manage trips</span>
            </button>

            <button
              type="button"
              className={`auth-modal-account-btn ${accountType === 'hotel_manager' ? 'auth-modal-account-btn--active' : ''}`}
              onClick={() => handleAccountTypeChange('hotel_manager')}
            >
              <div className="auth-modal-account-btn__header">
                <Building2 size={16} />
                <span>Hotel Manager</span>
              </div>
              <span className="auth-modal-account-btn__desc">Manage rooms, rates & stays</span>
            </button>
          </div>
        )}

        {/* Dual Mode Switcher Tabs (Sign In vs Register) */}
        {authMode !== 'forgot' && !authSuccess && !emailVerificationPending && !managerApprovalPending && (
          <div className="auth-modal-tabs">
            <button
              type="button"
              className={`auth-modal-tab ${authMode === 'signin' ? 'auth-modal-tab--active' : ''}`}
              onClick={() => {
                setAuthMode('signin');
                setErrorMsg('');
                setSuggestedType(null);
              }}
            >
              Sign In
            </button>
            <button
              type="button"
              className={`auth-modal-tab ${authMode === 'signup' ? 'auth-modal-tab--active' : ''}`}
              onClick={() => {
                setAuthMode('signup');
                setErrorMsg('');
                setSuggestedType(null);
              }}
            >
              Register
            </button>
          </div>
        )}

        {/* ── STATE 1: Genuine Successful Authentication ── */}
        {authSuccess ? (
          <div className="auth-modal-success">
            <div className="auth-modal-success__icon">
              <CheckCircle2 size={44} />
            </div>
            <h3>{successUser ? `Welcome back, ${successUser.fullName.split(' ')[0]}!` : 'Authenticated!'}</h3>
            <p>
              {successUser?.role === 'customer'
                ? 'Redirecting to your Customer Portal…'
                : (successUser?.role === 'hotel_manager' || successUser?.role === 'manager')
                ? 'Redirecting to the Hotel Manager Dashboard…'
                : successUser?.role === 'admin'
                ? 'Redirecting to Administration Panel…'
                : 'Session verified. Welcome to HOTEL XPERIENCE.'}
            </p>
            {successUser?.role && (
              <span className="auth-modal-role-badge">{successUser.role.replace('_', ' ')}</span>
            )}
          </div>
        ) : emailVerificationPending ? (
          /* ── STATE 2: Email Confirmation Required (No fake login) ── */
          <div className="auth-modal-notice-card">
            <div className="auth-modal-notice-icon auth-modal-notice-icon--mail">
              <Mail size={32} />
            </div>
            <h3 className="auth-modal-notice-title">Confirm Your Email Address</h3>
            <p className="auth-modal-notice-text">
              We sent a verification link to <strong>{emailVerificationPending.email}</strong>.
              Please click the link in your email to activate your HOTEL XPERIENCE account.
            </p>

            <div className="auth-modal-notice-box">
              <strong>Next steps:</strong>
              <div style={{ marginTop: '4px' }}>
                1. Open your inbox and click the confirmation link.<br />
                2. Return here and sign in with your password.<br />
                3. If using Supabase without custom SMTP, please check your spam folder.
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary auth-modal-submit"
              onClick={() => {
                setEmailVerificationPending(null);
                setAuthMode('signin');
                setErrorMsg('');
              }}
            >
              Proceed to Sign In
              <ArrowRight size={14} />
            </button>
          </div>
        ) : managerApprovalPending ? (
          /* ── STATE 3: Manager Registration Awaiting Admin Approval ── */
          <div className="auth-modal-notice-card">
            <div className="auth-modal-notice-icon auth-modal-notice-icon--clock">
              <Clock size={32} />
            </div>
            <h3 className="auth-modal-notice-title">Manager Access Awaiting Approval</h3>
            <p className="auth-modal-notice-text">
              Your registration for <strong>{managerApprovalPending.hotelName}</strong> has been received and is pending administrator verification. Please check your registered email for updates. Once approved, you will receive an official confirmation email allowing you to log in to your Manager Dashboard.
            </p>

            <div className="auth-modal-notice-box">
              <strong>Account Status: Pending Administrator Review</strong>
              <div style={{ marginTop: '6px', lineHeight: '1.5' }}>
                • Your credentials are safe and registered.<br />
                • Check your registered email inbox for administrative updates.<br />
                • You will receive an official confirmation email allowing you to log in to your Manager Dashboard.
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary auth-modal-submit"
              onClick={async () => {
                setManagerApprovalPending(null);
                setErrorMsg('');
                closeAuth();
                await signOut();
                navigate('/', { replace: true });
              }}
            >
              Acknowledge & Close
            </button>
          </div>
        ) : authMode === 'forgot' ? (
          forgotSuccess ? (
            <div className="auth-modal-success">
              <div className="auth-modal-success__icon">
                <CheckCircle2 size={44} />
              </div>
              <h3>Recovery Email Dispatched</h3>
              <p>
                Password instructions have been sent to <strong>{forgotEmail}</strong>.
              </p>
              <button 
                type="button"
                className="btn btn-primary auth-modal-submit"
                onClick={() => {
                  setForgotSuccess(false);
                  setAuthMode('signin');
                }}
              >
                Back to Sign In
              </button>
            </div>
          ) : (
            /* Forgot Password Form */
            <form onSubmit={handleForgotSubmit} className="auth-modal-form" noValidate>
              {errorMsg && <div className="auth-modal-error">{errorMsg}</div>}

              <div className="auth-modal-field">
                <label className="auth-modal-label">Email Address</label>
                <div className="auth-modal-input-wrap">
                  <Mail size={16} className="auth-modal-input-icon" />
                  <input
                    type="email"
                    className="auth-modal-input"
                    placeholder="name@example.com"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    required
                    autoFocus
                  />
                </div>
              </div>

              <button
                type="submit"
                className="btn btn-primary auth-modal-submit"
                disabled={isLoading}
              >
                {isLoading ? 'Sending link...' : 'Send Recovery Link'}
              </button>

              <button
                type="button"
                className="auth-modal-back-btn"
                onClick={() => {
                  setErrorMsg('');
                  setAuthMode('signin');
                }}
              >
                ← Back to Sign In
              </button>
            </form>
          )
        ) : (
          /* Main Sign In / Register Forms */
          <>
            {/* Social Google OAuth Button */}
            <div className="auth-modal-social">
              <button
                type="button"
                className="auth-modal-social-btn"
                onClick={handleGoogleSignIn}
                disabled={isLoading || isGoogleLoading}
              >
                <svg width="18" height="18" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
                </svg>
                <span>{isGoogleLoading ? 'Connecting to Google...' : 'Continue with Google'}</span>
              </button>
            </div>

            <div className="auth-modal-divider">
              <span>or continue with email as {accountType === 'hotel_manager' ? 'Hotel Manager' : 'Customer'}</span>
            </div>

            {errorMsg && (
              <div className={`auth-modal-error ${errorMsg.includes('under review') ? 'auth-modal-error--warning' : ''}`}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                  {errorMsg.includes('under review') && (
                    <Clock size={16} style={{ flexShrink: 0, marginTop: '2px', color: '#b45309' }} />
                  )}
                  <span>{errorMsg}</span>
                </div>
                {suggestedType && (
                  <button
                    type="button"
                    className="auth-modal-switch-action-btn"
                    onClick={() => handleAccountTypeChange(suggestedType)}
                  >
                    <ArrowLeftRight size={13} />
                    Switch to {suggestedType === 'hotel_manager' ? 'Hotel Manager' : 'Customer'} Portal
                  </button>
                )}
              </div>
            )}

            <form onSubmit={handleSubmit} className="auth-modal-form" noValidate>
              {/* Register: Full Name */}
              {authMode === 'signup' && (
                <div className="auth-modal-field">
                  <label className="auth-modal-label">
                    {accountType === 'hotel_manager' ? 'Full Name (Owner or General Manager)' : 'Full Name'}
                  </label>
                  <div className="auth-modal-input-wrap">
                    <User size={16} className="auth-modal-input-icon" />
                    <input
                      type="text"
                      className="auth-modal-input"
                      placeholder="e.g. Somtochukwu Obi"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                    />
                  </div>
                </div>
              )}

              {/* Register Hotel Manager: Hotel Name */}
              {authMode === 'signup' && accountType === 'hotel_manager' && (
                <div className="auth-modal-field">
                  <label className="auth-modal-label">Hotel / Property Name</label>
                  <div className="auth-modal-input-wrap">
                    <Building2 size={16} className="auth-modal-input-icon" />
                    <input
                      type="text"
                      className="auth-modal-input"
                      placeholder="e.g. Abraka Grand Palms Hotel"
                      value={hotelName}
                      onChange={(e) => setHotelName(e.target.value)}
                      required
                    />
                  </div>
                </div>
              )}

              {/* Email Address */}
              <div className="auth-modal-field">
                <label className="auth-modal-label">Email Address</label>
                <div className="auth-modal-input-wrap">
                  <Mail size={16} className="auth-modal-input-icon" />
                  <input
                    type="email"
                    className="auth-modal-input"
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
              </div>

              {/* Register: Contact Phone */}
              {authMode === 'signup' && (
                <div className="auth-modal-field">
                  <label className="auth-modal-label">
                    Phone Number {accountType === 'customer' ? '(Optional)' : '(Required for Verification)'}
                  </label>
                  <div className="auth-modal-input-wrap">
                    <Phone size={16} className="auth-modal-input-icon" />
                    <input
                      type="tel"
                      className="auth-modal-input"
                      placeholder="+234 800 000 0000"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      required={accountType === 'hotel_manager'}
                    />
                  </div>
                </div>
              )}

              {/* Password */}
              <div className="auth-modal-field">
                <div className="auth-modal-field-header">
                  <label className="auth-modal-label">Password</label>
                  {authMode === 'signin' && (
                    <button
                      type="button"
                      className="auth-modal-forgot"
                      onClick={() => {
                        setForgotEmail(email);
                        setForgotSuccess(false);
                        setErrorMsg('');
                        setAuthMode('forgot');
                      }}
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="auth-modal-input-wrap">
                  <Lock size={16} className="auth-modal-input-icon" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    className="auth-modal-input"
                    placeholder="••••••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="auth-modal-eye"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {/* Register: Confirm Password */}
              {authMode === 'signup' && (
                <div className="auth-modal-field">
                  <label className="auth-modal-label">Confirm Password</label>
                  <div className="auth-modal-input-wrap">
                    <Lock size={16} className="auth-modal-input-icon" />
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      className="auth-modal-input"
                      placeholder="••••••••••••"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      className="auth-modal-eye"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                    >
                      {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              )}

              {/* Sign In: Remember Me */}
              {authMode === 'signin' && (
                <div className="auth-modal-options">
                  <label className="auth-modal-checkbox-label">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="auth-modal-checkbox"
                    />
                    <span>Remember me for 30 days</span>
                  </label>
                </div>
              )}

              {/* Submit Button */}
              <button
                type="submit"
                className="btn btn-primary auth-modal-submit"
                disabled={isLoading || isGoogleLoading}
              >
                {isLoading && !isGoogleLoading ? (
                  'Authenticating...'
                ) : authMode === 'signin' ? (
                  <>
                    Sign In as {accountType === 'hotel_manager' ? 'Hotel Manager' : 'Customer'}
                    <ArrowRight size={14} />
                  </>
                ) : (
                  <>
                    Register as {accountType === 'hotel_manager' ? 'Hotel Manager' : 'Customer'}
                    <ArrowRight size={14} />
                  </>
                )}
              </button>
            </form>

            {/* Bottom State Switch */}
            <div className="auth-modal-toggle">
              {authMode === 'signin' ? (
                <p>
                  Don't have an account?{' '}
                  <button
                    type="button"
                    className="auth-modal-switch-btn"
                    onClick={() => { setAuthMode('signup'); setErrorMsg(''); }}
                  >
                    Create Account
                  </button>
                </p>
              ) : (
                <p>
                  Already have an account?{' '}
                  <button
                    type="button"
                    className="auth-modal-switch-btn"
                    onClick={() => { setAuthMode('signin'); setErrorMsg(''); }}
                  >
                    Sign In
                  </button>
                </p>
              )}
            </div>
          </>
        )}

        {/* Security badge footer */}
        <div className="auth-modal-footer">
          <ShieldCheck size={13} />
          <span>Encrypted with 256-bit SSL · HOTEL XPERIENCE Hospitality Network</span>
        </div>
      </div>
    </div>
  );
}
