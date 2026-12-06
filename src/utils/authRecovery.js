/**
 * Pure utilities for Supabase password recovery URL detection,
 * redirect target construction, and password policy validation.
 */

export function parseRecoveryUrlState(search = '', hash = '') {
  const cleanSearch = typeof search === 'string' && search.startsWith('?') ? search.slice(1) : (search || '');
  const cleanHash = typeof hash === 'string' && hash.startsWith('#') ? hash.slice(1) : (hash || '');

  const searchParams = new URLSearchParams(cleanSearch);
  const hashParams = new URLSearchParams(cleanHash);

  const getParam = (key) => hashParams.get(key) || searchParams.get(key) || '';

  const type = getParam('type').toLowerCase();
  const error = getParam('error').toLowerCase();
  const errorCode = getParam('error_code').toLowerCase();
  const errorDescription = getParam('error_description');

  const isExpiredOrDeniedError =
    error === 'access_denied' ||
    errorCode === 'otp_expired' ||
    errorCode === 'access_denied';

  if (isExpiredOrDeniedError || (error && (type === 'recovery' || errorDescription))) {
    const isExpired =
      errorCode === 'otp_expired' ||
      /expired/i.test(errorDescription || '');

    return {
      hasRecoveryToken: false,
      recoveryError: {
        code: errorCode || error || 'recovery_error',
        isExpired,
        message: isExpired
          ? 'This password recovery link has expired or has already been used. Please request a new recovery email.'
          : errorDescription || 'This password recovery link is invalid or denied. Please request a new recovery email.',
      },
    };
  }

  const hasAccessToken = Boolean(hashParams.get('access_token'));
  const hasRecoveryToken = type === 'recovery' && (hasAccessToken || Boolean(getParam('token_hash')) || Boolean(getParam('code')));

  return {
    hasRecoveryToken: hasRecoveryToken || type === 'recovery',
    recoveryError: null,
  };
}

export function getPasswordRecoveryRedirectUrl(origin = '') {
  const cleanOrigin = String(origin || '').trim().replace(/\/+$/, '');
  return cleanOrigin ? `${cleanOrigin}/reset-password` : '/reset-password';
}

/**
 * Validates new password input without trimming or modifying characters.
 */
export function validateNewPasswordInput(newPassword, confirmPassword) {
  if (typeof newPassword !== 'string' || newPassword.length < 6) {
    return {
      valid: false,
      error: 'Password must be at least 6 characters long.',
    };
  }
  if (newPassword !== confirmPassword) {
    return {
      valid: false,
      error: 'Passwords do not match.',
    };
  }
  return { valid: true, error: null };
}
