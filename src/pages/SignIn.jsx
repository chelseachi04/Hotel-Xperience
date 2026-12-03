import { useState } from 'react';
import { 
  KeyRound, Mail, Lock, Eye, EyeOff, User, 
  ArrowRight, CheckCircle2, ShieldCheck, X,
  Building2, Phone, Clock, AlertCircle, ArrowLeftRight
} from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabaseClient';
import ThemeToggle from '../components/ThemeToggle';
import logoImg from '../assets/logo.jpg';
import './SignIn.css';

export default function SignIn({ defaultMode = 'signin' }) {
  const { signIn, register, resetPassword, signOut } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const initialType = searchParams.get('type') === 'hotel_manager' ? 'hotel_manager' : 'customer';
  const initialMode = searchParams.get('mode') || defaultMode;

  const [mode, setMode] = useState(initialMode); // 'signin' or 'signup'
  const [accountType, setAccountType] = useState(initialType); // 'customer' or 'hotel_manager'
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSent, setForgotSent] = useState(false);
  const [forgotError, setForgotError] = useState('');

  // Form states
  const [fullName, setFullName] = useState('');
  const [hotelName, setHotelName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Status states
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [authSuccess, setAuthSuccess] = useState(false);
  const [successUser, setSuccessUser] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [suggestedType, setSuggestedType] = useState(null);
  const [emailVerificationPending, setEmailVerificationPending] = useState(null);
  const [managerApprovalPending, setManagerApprovalPending] = useState(null);

  const handleAccountTypeChange = (type) => {
    setAccountType(type);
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

    if (mode === 'signup') {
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
    } else if (mode === 'signin') {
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
      if (mode === 'signin') {
        const result = await signIn(cleanEmail, cleanPassword, accountType);

        if (!result.success) {
          setErrorMsg(result.error);
          if (result.suggestedAccountType) {
            setSuggestedType(result.suggestedAccountType);
          }
          return;
        }

        setSuccessUser(result.user);
        setAuthSuccess(true);
        setTimeout(() => {
          navigate(result.redirectTo || '/');
        }, 1200);
      } else {
        // Register flow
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
      setForgotError('Please enter a valid email address.');
      return;
    }
    setForgotError('');
    setIsLoading(true);
    try {
      if (typeof resetPassword === 'function') {
        const result = await resetPassword(cleanEmail);
        if (result && result.success) {
          setForgotSent(true);
          setForgotError('');
        } else {
          setForgotSent(false);
          setForgotError(result?.error || 'Unable to send reset link. Please try again shortly.');
        }
      } else {
        setForgotSent(false);
        setForgotError('Password recovery service is temporarily unavailable.');
      }
    } catch (err) {
      setForgotSent(false);
      setForgotError(err.message || 'Failed to send reset link.');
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
        // Pre-check if Google OAuth is enabled in Supabase project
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
    <div className="auth-page">
      <div className="auth-theme-toggle-bar">
        <ThemeToggle />
      </div>
      <div className="auth-container">
        {/* Auth Brand Header */}
        <div className="auth-header">
          <Link to="/" className="auth-brand">
            <img src={logoImg} alt="HOTEL XPERIENCE" className="auth-brand__img" />
            <span className="auth-brand__name">HOTEL XPERIENCE</span>
          </Link>
          <span className="eyebrow" style={{ marginTop: '12px' }}>
            {accountType === 'hotel_manager' ? 'HOTEL MANAGER PORTAL' : 'GUEST & TRAVEL PORTAL'}
          </span>
          <h1 className="auth-title">
            {emailVerificationPending
              ? 'Verify Your Email'
              : managerApprovalPending
              ? 'Approval Pending'
              : mode === 'signin'
              ? (accountType === 'hotel_manager' ? 'Sign in as Hotel Manager' : 'Welcome back to HOTEL XPERIENCE')
              : (accountType === 'hotel_manager' ? 'Register Hotel Manager Account' : 'Create your HOTEL XPERIENCE account')}
          </h1>
          <p className="auth-subtitle">
            {emailVerificationPending
              ? 'We have sent an activation link to complete your account registration.'
              : managerApprovalPending
              ? 'Your manager registration is awaiting administrator verification before access is granted.'
              : mode === 'signin' 
              ? (accountType === 'hotel_manager'
                  ? 'Manage your hotel listing, room categories, live availability, and guest arrivals.'
                  : 'Access your verified Abraka reservations, saved stays, and personal concierge desk.')
              : (accountType === 'hotel_manager'
                  ? 'Register your property on the HOTEL XPERIENCE hospitality network across Abraka.'
                  : 'Join to reserve vetted stays, manage booking itineraries, and enjoy local perks.')}
          </p>
        </div>

        {/* Auth Card */}
        <div className="auth-card">
          {/* Account Type Selector (Only on main forms) */}
          {!authSuccess && !emailVerificationPending && !managerApprovalPending && (
            <div className="auth-account-types">
              <button
                type="button"
                className={`auth-account-btn ${accountType === 'customer' ? 'auth-account-btn--active' : ''}`}
                onClick={() => handleAccountTypeChange('customer')}
              >
                <div className="auth-account-btn__header">
                  <User size={16} />
                  <span>Customer</span>
                </div>
                <span className="auth-account-btn__desc">Book stays & reservations</span>
              </button>

              <button
                type="button"
                className={`auth-account-btn ${accountType === 'hotel_manager' ? 'auth-account-btn--active' : ''}`}
                onClick={() => handleAccountTypeChange('hotel_manager')}
              >
                <div className="auth-account-btn__header">
                  <Building2 size={16} />
                  <span>Hotel Manager</span>
                </div>
                <span className="auth-account-btn__desc">Manage rooms, rates & stays</span>
              </button>
            </div>
          )}

          {/* Mode Switcher Tabs */}
          {!authSuccess && !emailVerificationPending && !managerApprovalPending && (
            <div className="auth-tabs">
              <button
                type="button"
                className={`auth-tab ${mode === 'signin' ? 'auth-tab--active' : ''}`}
                onClick={() => {
                  setMode('signin');
                  setErrorMsg('');
                  setSuggestedType(null);
                }}
              >
                Sign In
              </button>
              <button
                type="button"
                className={`auth-tab ${mode === 'signup' ? 'auth-tab--active' : ''}`}
                onClick={() => {
                  setMode('signup');
                  setErrorMsg('');
                  setSuggestedType(null);
                }}
              >
                Sign Up
              </button>
            </div>
          )}

          {authSuccess ? (
            <div className="auth-success-state">
              <div className="auth-success-icon">
                <CheckCircle2 size={48} />
              </div>
              <h3>
                {successUser ? `Welcome, ${successUser.fullName.split(' ')[0]}!` : 'Signed in successfully!'}
              </h3>
              <p>
                {successUser?.role === 'customer'
                  ? 'Redirecting to your Customer Portal…'
                  : (successUser?.role === 'hotel_manager' || successUser?.role === 'manager')
                  ? 'Redirecting to the Hotel Manager Dashboard…'
                  : successUser?.role === 'admin'
                  ? 'Redirecting to Admin Dashboard…'
                  : 'Welcome to HOTEL XPERIENCE Abraka. Redirecting you to your homepage...'}
              </p>
            </div>
          ) : emailVerificationPending ? (
            /* Email Confirmation Required Card */
            <div className="auth-notice-card">
              <div className="auth-notice-icon auth-notice-icon--mail">
                <Mail size={32} />
              </div>
              <h3 className="auth-notice-title">Confirm Your Email Address</h3>
              <p className="auth-notice-text">
                We sent a verification link to <strong>{emailVerificationPending.email}</strong>.
                Please verify your email address to activate your account.
              </p>

              <div className="auth-notice-box">
                <strong>Next steps:</strong>
                <div style={{ marginTop: '4px' }}>
                  1. Check your email inbox (and spam folder).<br />
                  2. Click the verification link.<br />
                  3. Return and sign in with your credentials.
                </div>
              </div>

              <button
                type="button"
                className="btn btn-primary auth-submit-btn"
                onClick={() => {
                  setEmailVerificationPending(null);
                  setMode('signin');
                  setErrorMsg('');
                }}
              >
                Go to Sign In
                <ArrowRight size={14} />
              </button>
            </div>
          ) : managerApprovalPending ? (
            /* Manager Approval Pending Card */
            <div className="auth-notice-card">
              <div className="auth-notice-icon auth-notice-icon--clock">
                <Clock size={32} />
              </div>
              <h3 className="auth-notice-title">Manager Access Awaiting Approval</h3>
              <p className="auth-notice-text">
                Your registration for <strong>{managerApprovalPending.hotelName}</strong> has been received and is pending administrator verification. Please check your registered email for updates. Once approved, you will receive an official confirmation email allowing you to log in to your Manager Dashboard.
              </p>

              <div className="auth-notice-box">
                <strong>Status: Pending Verification</strong>
                <div style={{ marginTop: '6px', lineHeight: '1.5' }}>
                  • Your credentials are safe and registered.<br />
                  • The administrator will review your property details.<br />
                  • You will receive an official approval email once your manager account is active.
                </div>
              </div>

              <button
                type="button"
                className="btn btn-primary auth-submit-btn"
                onClick={async () => {
                  await signOut();
                  navigate('/', { replace: true });
                }}
              >
                Acknowledge & Close
              </button>
            </div>
          ) : (
            <>
              {/* Social Login Options */}
              <div className="auth-social">
                <button 
                  type="button" 
                  className="auth-social-btn"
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

              <div className="auth-divider">
                <span>or continue with email as {accountType === 'hotel_manager' ? 'Hotel Manager' : 'Customer'}</span>
              </div>

              {errorMsg && (
                <div className={`auth-error-banner ${errorMsg.includes('under review') ? 'auth-error-banner--warning' : ''}`}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    {errorMsg.includes('under review') && (
                      <Clock size={16} style={{ flexShrink: 0, marginTop: '2px', color: '#b45309' }} />
                    )}
                    <span>{errorMsg}</span>
                  </div>
                  {suggestedType && (
                    <button
                      type="button"
                      className="auth-switch-action-btn"
                      onClick={() => handleAccountTypeChange(suggestedType)}
                    >
                      <ArrowLeftRight size={13} />
                      Switch to {suggestedType === 'hotel_manager' ? 'Hotel Manager' : 'Customer'} Portal
                    </button>
                  )}
                </div>
              )}

              {/* Form */}
              <form onSubmit={handleSubmit} className="auth-form" noValidate>
                {mode === 'signup' && (
                  <div className="auth-field">
                    <label className="auth-label">
                      {accountType === 'hotel_manager' ? 'Full Name (Owner or General Manager)' : 'Full Name'}
                    </label>
                    <div className="auth-input-wrap">
                      <User size={16} className="auth-input-icon" />
                      <input
                        type="text"
                        className="auth-input"
                        placeholder="e.g. Somtochukwu Obi"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                )}

                {mode === 'signup' && accountType === 'hotel_manager' && (
                  <div className="auth-field">
                    <label className="auth-label">Hotel / Property Name</label>
                    <div className="auth-input-wrap">
                      <Building2 size={16} className="auth-input-icon" />
                      <input
                        type="text"
                        className="auth-input"
                        placeholder="e.g. Abraka Grand Palms Hotel"
                        value={hotelName}
                        onChange={(e) => setHotelName(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                )}

                <div className="auth-field">
                  <label className="auth-label">Email Address</label>
                  <div className="auth-input-wrap">
                    <Mail size={16} className="auth-input-icon" />
                    <input
                      type="email"
                      className="auth-input"
                      placeholder="name@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>
                </div>

                {mode === 'signup' && (
                  <div className="auth-field">
                    <label className="auth-label">
                      Phone Number {accountType === 'customer' ? '(Optional)' : '(Required for Verification)'}
                    </label>
                    <div className="auth-input-wrap">
                      <Phone size={16} className="auth-input-icon" />
                      <input
                        type="tel"
                        className="auth-input"
                        placeholder="+234 800 000 0000"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        required={accountType === 'hotel_manager'}
                      />
                    </div>
                  </div>
                )}

                <div className="auth-field">
                  <div className="auth-field-header">
                    <label className="auth-label">Password</label>
                    {mode === 'signin' && (
                      <button
                        type="button"
                        className="auth-forgot-link"
                        onClick={() => {
                          setForgotEmail(email);
                          setForgotSent(false);
                          setForgotError('');
                          setShowForgotModal(true);
                        }}
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="auth-input-wrap">
                    <Lock size={16} className="auth-input-icon" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      className="auth-input"
                      placeholder="••••••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      className="auth-eye-btn"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                {mode === 'signup' && (
                  <div className="auth-field">
                    <label className="auth-label">Confirm Password</label>
                    <div className="auth-input-wrap">
                      <Lock size={16} className="auth-input-icon" />
                      <input
                        type={showConfirmPassword ? 'text' : 'password'}
                        className="auth-input"
                        placeholder="••••••••••••"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        required
                      />
                      <button
                        type="button"
                        className="auth-eye-btn"
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                        aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                      >
                        {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>
                )}

                {/* Remember Me */}
                {mode === 'signin' && (
                  <div className="auth-options">
                    <label className="auth-checkbox-label">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="auth-checkbox"
                      />
                      <span>Remember me for 30 days</span>
                    </label>
                  </div>
                )}

                {/* Primary Button */}
                <button
                  type="submit"
                  className="btn btn-primary auth-submit-btn"
                  disabled={isLoading || isGoogleLoading}
                >
                  {isLoading && !isGoogleLoading ? (
                    'Authenticating...'
                  ) : mode === 'signin' ? (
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

              {/* Bottom Toggle Link */}
              <div className="auth-toggle-footer">
                {mode === 'signin' ? (
                  <p>
                    Don’t have an account yet?{' '}
                    <button
                      type="button"
                      className="auth-switch-link"
                      onClick={() => {
                        setMode('signup');
                        setErrorMsg('');
                        setSuggestedType(null);
                      }}
                    >
                      Register
                    </button>
                  </p>
                ) : (
                  <p>
                    Already have an account?{' '}
                    <button
                      type="button"
                      className="auth-switch-link"
                      onClick={() => {
                        setMode('signin');
                        setErrorMsg('');
                        setSuggestedType(null);
                      }}
                    >
                      Sign In
                    </button>
                  </p>
                )}
              </div>
            </>
          )}
        </div>

        {/* Security badge */}
        <div className="auth-footer-badge">
          <ShieldCheck size={14} />
          <span>Encrypted with 256-bit SSL · HOTEL XPERIENCE Hospitality Network</span>
        </div>
      </div>

      {/* Forgot Password Modal */}
      {showForgotModal && (
        <div className="forgot-modal-overlay" onClick={() => setShowForgotModal(false)}>
          <div className="forgot-modal" onClick={e => e.stopPropagation()}>
            <button 
              className="forgot-modal__close" 
              onClick={() => {
                setShowForgotModal(false);
                setForgotError('');
                setForgotSent(false);
              }}
            >
              <X size={16} />
            </button>

            {forgotSent ? (
              <div className="forgot-modal__success">
                <CheckCircle2 size={36} color="#0f5132" />
                <h3>Password Reset Link Sent</h3>
                <p>
                  We have dispatched instructions to <strong>{forgotEmail}</strong>. Please check your inbox and spam folder.
                </p>
                <button 
                  className="btn btn-primary"
                  onClick={() => {
                    setShowForgotModal(false);
                    setForgotError('');
                    setForgotSent(false);
                  }}
                >
                  Return to Sign In
                </button>
              </div>
            ) : (
              <form onSubmit={handleForgotSubmit}>
                <h3>Reset your password</h3>
                <p className="forgot-modal__desc">
                  Enter your registered HOTEL XPERIENCE email address. We'll send you a secure verification link to choose a new password.
                </p>

                {forgotError && (
                  <div
                    className="auth-error-banner"
                    style={{
                      margin: '14px 0 6px',
                      padding: '10px 14px',
                      borderRadius: '8px',
                      background: '#fef2f2',
                      border: '1px solid #fecaca',
                      color: '#991b1b',
                      fontSize: '13px',
                      lineHeight: '1.45',
                    }}
                  >
                    {forgotError}
                  </div>
                )}

                <div className="auth-field" style={{ marginTop: '16px' }}>
                  <label className="auth-label">Email Address</label>
                  <div className="auth-input-wrap">
                    <Mail size={16} className="auth-input-icon" />
                    <input
                      type="email"
                      className="auth-input"
                      placeholder="name@example.com"
                      value={forgotEmail}
                      onChange={(e) => {
                        setForgotEmail(e.target.value);
                        if (forgotError) setForgotError('');
                      }}
                      required
                    />
                  </div>
                </div>

                <div className="forgot-modal__actions">
                  <button 
                    type="submit" 
                    className="btn btn-primary" 
                    style={{ width: '100%', justifyContent: 'center' }}
                    disabled={isLoading}
                  >
                    {isLoading ? 'Sending Link…' : 'Send Reset Link'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
