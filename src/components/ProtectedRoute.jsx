import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ShieldAlert, KeyRound, Lock, Clock, Building2, AlertTriangle, ArrowRight } from 'lucide-react';

/**
 * ProtectedRoute Guard
 * 
 * Enforces strict client-side role whitelisting and authentication verification.
 * Prevents unauthorized portal access, state snooping, and unapproved manager entry.
 *
 * @param {Object} props
 * @param {string[]} props.allowedRoles - Array of permitted roles, e.g. ['admin'], ['hotel_manager'], ['customer']
 * @param {React.ReactNode} props.children - Protected component to render if authorized
 */
export default function ProtectedRoute({ allowedRoles = [], role, children }) {
  const { currentUser, isAuthenticated, userRole, isLoadingSession, sessionError, retrySession, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  // Support both allowedRoles={['admin']} and role="admin"
  const rolesList = Array.isArray(allowedRoles) && allowedRoles.length > 0
    ? allowedRoles
    : (role ? [role] : []);

  // 1. Session Loading: Display branded verification spinner while restoring session
  if (isLoadingSession) {
    return (
      <div
        className="guard-loading-container"
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #0f2118 0%, #173827 100%)',
          color: '#ffffff',
          fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
          padding: '24px',
        }}
      >
        <div
          style={{
            width: '44px',
            height: '44px',
            border: '3px solid rgba(255, 255, 255, 0.15)',
            borderTopColor: '#22c55e',
            borderRadius: '50%',
            animation: 'spin 0.8s linear infinite',
            marginBottom: '18px',
          }}
        />
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
        <h3 style={{ fontSize: '17px', fontWeight: '600', margin: '0 0 6px', color: '#f0fdf4' }}>
          Verifying Session…
        </h3>
        <p style={{ fontSize: '13px', color: '#a7d5b8', margin: 0 }}>
          Securing your HOTEL XPERIENCE hospitality workspace
        </p>
      </div>
    );
  }

  // 1b. Session Profile Fetch Error: Render clear error state instead of silently treating as customer
  if (sessionError) {
    return (
      <div
        className="guard-denied-container"
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #0f2118 0%, #173827 100%)',
          padding: '24px',
          fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
        }}
      >
        <div
          style={{
            maxWidth: '480px',
            width: '100%',
            background: 'rgba(255, 255, 255, 0.05)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: '16px',
            padding: '32px 28px',
            textAlign: 'center',
            color: '#ffffff',
            boxShadow: '0 20px 40px rgba(0, 0, 0, 0.4)',
          }}
        >
          <div
            style={{
              width: '56px',
              height: '56px',
              borderRadius: '50%',
              background: 'rgba(239, 68, 68, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 20px',
              color: '#ef4444',
            }}
          >
            <AlertTriangle size={28} />
          </div>
          <h2 style={{ fontSize: '20px', fontWeight: '700', margin: '0 0 10px', color: '#fee2e2' }}>
            Database Verification Error
          </h2>
          <p style={{ fontSize: '14px', color: '#cbd5e1', lineHeight: '1.5', margin: '0 0 24px' }}>
            {sessionError}
          </p>
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
            <button
              onClick={retrySession}
              style={{
                padding: '10px 20px',
                background: '#22c55e',
                color: '#0f2118',
                border: 'none',
                borderRadius: '8px',
                fontWeight: '600',
                cursor: 'pointer',
              }}
            >
              Retry Verification
            </button>
            <button
              onClick={signOut}
              style={{
                padding: '10px 20px',
                background: 'rgba(255, 255, 255, 0.1)',
                color: '#ffffff',
                border: '1px solid rgba(255, 255, 255, 0.2)',
                borderRadius: '8px',
                fontWeight: '600',
                cursor: 'pointer',
              }}
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 2. Unauthenticated: Immediately redirect to home with openAuth=true to trigger login modal
  if (!isAuthenticated || !currentUser) {
    return <Navigate to="/?openAuth=true" replace state={{ from: location.pathname }} />;
  }

  // 2b. Manager Authorization Check & Pending Approval Guard
  // Evaluates both profile/currentUser role and userRole from AuthContext
  const profile = currentUser;
  const isManager =
    profile?.role === 'manager' ||
    profile?.role === 'hotel_manager' ||
    userRole === 'manager' ||
    userRole === 'hotel_manager';

  // Do NOT display the "Manager Application Under Review" modal/screen if isManager is true.
  // Only show that screen if profile?.role === 'pending_manager' or if profile?.role === 'customer' with an active pending hotel application.
  const isPendingManager =
    !isManager && (
      profile?.role === 'pending_manager' ||
      profile?.role === 'pending_approval' ||
      userRole === 'pending_manager' ||
      userRole === 'pending_approval' ||
      ((profile?.role === 'customer' || userRole === 'customer') && profile?.managerStatus === 'pending')
    );

  if (isPendingManager) {
    return (
      <div
        className="guard-denied-container"
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #0f2118 0%, #173827 100%)',
          padding: '24px',
          fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
          color: '#0f2118',
        }}
      >
        <div
          className="guard-denied-card"
          style={{
            maxWidth: '480px',
            width: '100%',
            background: '#ffffff',
            borderRadius: '20px',
            boxShadow: '0 24px 48px rgba(0, 0, 0, 0.25)',
            border: '1px solid #fef08a',
            padding: '36px 30px',
            textAlign: 'center',
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: '5px',
              background: '#eab308',
            }}
          />

          <div
            style={{
              width: '64px',
              height: '64px',
              borderRadius: '50%',
              background: '#fefce8',
              color: '#ca8a04',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 18px',
              border: '2px solid #fef08a',
            }}
          >
            <Clock size={32} strokeWidth={2} />
          </div>

          <span
            style={{
              display: 'inline-block',
              fontSize: '11px',
              fontWeight: '700',
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              color: '#854d0e',
              background: '#fefce8',
              padding: '4px 12px',
              borderRadius: '999px',
              marginBottom: '12px',
            }}
          >
            Account Status: Pending Approval
          </span>

          <h2
            style={{
              fontSize: '22px',
              fontWeight: '800',
              color: '#0f2118',
              letterSpacing: '-0.02em',
              margin: '0 0 10px',
            }}
          >
            Manager Application Under Review
          </h2>

          <p
            style={{
              fontSize: '14px',
              color: '#475569',
              lineHeight: '1.6',
              margin: '0 0 24px',
            }}
          >
            Your manager application is still under review. You will receive an email as soon as an administrator approves your account.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <button
              type="button"
              onClick={async () => {
                await signOut();
                navigate('/', { replace: true });
              }}
              style={{
                width: '100%',
                padding: '13px 20px',
                background: '#1a5f3a',
                color: '#ffffff',
                border: 'none',
                borderRadius: '11px',
                fontWeight: '600',
                fontSize: '14px',
                cursor: 'pointer',
                transition: 'background 0.2s',
              }}
            >
              Sign Out & Return to Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 2c. Manager Strict Redirection: Managers attempting to access Customer Portal must be strictly redirected to Manager Dashboard
  if (isManager && !rolesList.includes('manager') && !rolesList.includes('hotel_manager')) {
    return <Navigate to="/manager/dashboard" replace />;
  }

  // 3. Strict Role Verification
  const isAllowed =
    rolesList.length === 0 ||
    rolesList.includes(userRole) ||
    (isManager && (rolesList.includes('manager') || rolesList.includes('hotel_manager'))) ||
    (userRole === 'admin');

  if (!isAllowed) {
    // Determine the user's legitimate authorized destination
    const authorizedHome =
      userRole === 'admin'
        ? '/admin/dashboard'
        : isManager
        ? '/manager/dashboard'
        : '/dashboard';

    const roleDisplayName =
      userRole === 'admin'
        ? 'Platform Administrator'
        : isManager
        ? 'Hotel Manager'
        : 'Customer';

    const requiredRolesDisplay = rolesList
      .map(r => (r === 'admin' ? 'Administrator' : (r === 'hotel_manager' || r === 'manager') ? 'Hotel Manager' : 'Customer'))
      .join(' or ');

    return (
      <div
        className="guard-denied-container"
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #0f2118 0%, #173827 100%)',
          padding: '24px',
          fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
          color: '#0f2118',
        }}
      >
        <div
          className="guard-denied-card"
          style={{
            maxWidth: '480px',
            width: '100%',
            background: '#ffffff',
            borderRadius: '20px',
            boxShadow: '0 24px 48px rgba(0, 0, 0, 0.25)',
            border: '1px solid #fee2e2',
            padding: '36px 30px',
            textAlign: 'center',
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          {/* Top subtle danger accent */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: '5px',
              background: '#dc2626',
            }}
          />

          <div
            style={{
              width: '64px',
              height: '64px',
              borderRadius: '50%',
              background: '#fef2f2',
              color: '#dc2626',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 18px',
              border: '2px solid #fee2e2',
            }}
          >
            <ShieldAlert size={32} strokeWidth={2} />
          </div>

          <span
            style={{
              display: 'inline-block',
              fontSize: '11px',
              fontWeight: '700',
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              color: '#dc2626',
              background: '#fef2f2',
              padding: '4px 12px',
              borderRadius: '999px',
              marginBottom: '12px',
            }}
          >
            403 · Access Forbidden
          </span>

          <h2
            style={{
              fontSize: '22px',
              fontWeight: '800',
              color: '#0f2118',
              letterSpacing: '-0.02em',
              margin: '0 0 8px',
            }}
          >
            Restricted Portal
          </h2>

          <p
            style={{
              fontSize: '14px',
              color: '#64748b',
              lineHeight: '1.55',
              margin: '0 0 20px',
            }}
          >
            You do not have permission to access this section. This portal requires{' '}
            <strong style={{ color: '#0f2118' }}>{requiredRolesDisplay}</strong> privileges, but your
            active session is authenticated as{' '}
            <strong style={{ color: '#dc2626' }}>{roleDisplayName}</strong> ({currentUser.email}).
          </p>

          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '12px 16px',
              marginBottom: '24px',
              fontSize: '13px',
              color: '#475569',
              textAlign: 'left',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <Lock size={16} color="#64748b" style={{ flexShrink: 0 }} />
            <span>
              URL tampering detected on <code>{location.pathname}</code>. State and sensitive assets
              remain isolated.
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <button
              type="button"
              id="btn-return-authorized-portal"
              onClick={() => navigate(authorizedHome, { replace: true })}
              style={{
                width: '100%',
                padding: '13px 20px',
                background: '#1a5f3a',
                color: '#ffffff',
                border: 'none',
                borderRadius: '11px',
                fontWeight: '600',
                fontSize: '14px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                transition: 'background 0.2s',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = '#144d2e')}
              onMouseLeave={(e) => (e.currentTarget.style.background = '#1a5f3a')}
            >
              Return to Your Authorized Dashboard
            </button>

            <button
              type="button"
              id="btn-return-home"
              onClick={() => navigate('/', { replace: true })}
              style={{
                width: '100%',
                padding: '11px 20px',
                background: 'transparent',
                color: '#64748b',
                border: '1px solid #cbd5e1',
                borderRadius: '11px',
                fontWeight: '500',
                fontSize: '14px',
                cursor: 'pointer',
                transition: 'all 0.18s',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = '#94a3b8';
                e.currentTarget.style.color = '#334155';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = '#cbd5e1';
                e.currentTarget.style.color = '#64748b';
              }}
            >
              Back to HOTEL XPERIENCE Home
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3. User is authenticated and permitted: render protected content
  return children;
}
