import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { ACCOUNT_LIFECYCLE_EDGE_FN_DEPLOYED } from '../services/userService';
import {
  parseRecoveryUrlState,
  getPasswordRecoveryRedirectUrl,
  validateNewPasswordInput,
} from '../utils/authRecovery';

const AuthContext = createContext(null);

// ─── Route Helpers ──────────────────────────────────────────────────────────
export function getRedirectPathForRole(role) {
  if (role === 'admin') return '/admin/dashboard';
  if (role === 'hotel_manager' || role === 'manager') return '/manager/dashboard';
  return '/dashboard';
}

// ─── Utility Helpers ────────────────────────────────────────────────────────
function deriveInitials(name) {
  if (!name) return 'U';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatAuthError(error) {
  if (!error) return 'An error occurred during authentication.';
  const msg = error.message || String(error);
  const code = error.code || '';

  if (code === 'over_email_send_rate_limit' || msg.includes('over_email_send_rate_limit') || msg.toLowerCase().includes('email rate limit exceeded')) {
    return 'Supabase email send rate limit exceeded. The platform hourly email quota has temporarily been reached. Please wait a few minutes before trying again, or configure Custom SMTP in your Supabase project dashboard.';
  }
  if (code === 'invalid_credentials' || msg.includes('Invalid login credentials')) {
    return 'Invalid email or password. Please verify your credentials.';
  }
  if (code === 'user_already_exists' || msg.includes('User already registered') || msg.includes('already exists')) {
    return 'An account with this email already exists. Please sign in instead.';
  }
  if (msg.includes('Password should be at least 6 characters')) {
    return 'Password must be at least 6 characters long.';
  }
  if (code === 'email_not_confirmed' || msg.includes('Email not confirmed')) {
    return 'Email confirmation required. Please check your email inbox and verify your account before signing in.';
  }
  if (code === 'email_provider_disabled' || msg.includes('Email provider is disabled')) {
    return 'Email authentication is disabled in this project. Please enable it in the Supabase Dashboard.';
  }
  if (msg.includes('email_address_invalid') || (msg.includes('Email address') && msg.includes('invalid'))) {
    return 'The provided email address is invalid. Please enter a valid, deliverable email address.';
  }
  if (code === 'user_not_found' || msg.toLowerCase().includes('user not found')) {
    return 'No account was found with this email address. Please check your spelling or register.';
  }
  if (code === 'otp_disabled' || msg.includes('Signups not allowed for otp')) {
    return 'One-time passcode sign-in is not enabled for new accounts. Please sign in with your password.';
  }
  if (msg.toLowerCase().includes('rate limit')) {
    return 'Too many login attempts. Please wait a moment and try again.';
  }
  return msg;
}


const STORAGE_KEY_SAVED_HOTELS = 'lodgekeys_saved_hotels';

function getLocalSavedHotels() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SAVED_HOTELS);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveLocalSavedHotels(saved) {
  try {
    localStorage.setItem(STORAGE_KEY_SAVED_HOTELS, JSON.stringify(saved));
  } catch { /* noop */ }
}

function formatAccountStatusError(profile) {
  const status = String(profile?.accountStatus || 'suspended').toLowerCase();
  const statusLabel = status === 'deactivated' ? 'deactivated' : 'suspended';
  const reasonText = profile?.suspendedReason ? ` Reason: ${profile.suspendedReason}.` : '';
  return `Your account has been ${statusLabel}.${reasonText} Please contact HOTEL XPERIENCE support.`;
}

// ─── Authoritative Profile & Property Fetcher ───────────────────────────────
async function fetchUserProfileAndHotel(authUser) {
  if (!authUser) return null;

  try {
    // 1. Authoritative query from public.profiles
    let { data: profile, error } = await supabase
      .from('profiles')
      .select('id, full_name, email, phone, role, initials, avatar_url, account_status, suspended_reason, created_at')
      .eq('id', authUser.id)
      .maybeSingle();

    if (error) {
      console.error('Database query error on public.profiles:', error.message);
      throw error;
    }

    // Fallback: If profile row wasn't provisioned yet by trigger, safely provision profile
    if (!profile) {
      try {
        const fallbackName = authUser.user_metadata?.full_name || authUser.user_metadata?.name || authUser.email?.split('@')[0] || 'User';
        const fallbackPhone = authUser.user_metadata?.phone || null;
        const fallbackInitials = deriveInitials(fallbackName);
        const { data: newProfile, error: insErr } = await supabase
          .from('profiles')
          .insert({
            id: authUser.id,
            full_name: fallbackName,
            email: (authUser.email || '').toLowerCase(),
            phone: fallbackPhone,
            role: 'customer', // Enforce customer role on public signup
            initials: fallbackInitials,
          })
          .select('id, full_name, email, phone, role, initials, avatar_url, account_status, suspended_reason, created_at')
          .maybeSingle();

        if (!insErr && newProfile) {
          profile = newProfile;
        }
      } catch (e) {
        console.warn('Self-provisioning profile fallback warning:', e);
      }
    }

    if (!profile) {
      throw new Error('Account profile record could not be loaded from public.profiles. Please check database permissions or try again.');
    }

    const email = profile?.email || authUser.email;
    const fullName = profile?.full_name || authUser.user_metadata?.full_name || authUser.user_metadata?.name || email?.split('@')[0] || 'User';
    const phone = profile?.phone || authUser.user_metadata?.phone || '';
    const initials = profile?.initials || deriveInitials(fullName);

    // 2. Query public.hotel_managers for property assignments (supports multi-hotel managers)
    let managerRows = [];
    let managerData = null;
    try {
      const { data: mgrRows, error: mgrErr } = await supabase
        .from('hotel_managers')
        .select(`
          hotel_id,
          is_primary,
          created_at,
          hotels:hotel_id (
            id,
            slug,
            name
          )
        `)
        .eq('user_id', authUser.id)
        .order('is_primary', { ascending: false })
        .order('created_at', { ascending: true });
      if (!mgrErr && Array.isArray(mgrRows)) {
        managerRows = mgrRows;
        managerData = mgrRows.find((r) => r.is_primary) || mgrRows[0] || null;
      }
    } catch (err) {
      console.warn('Notice: hotel_managers query warning:', err);
    }

    // Server-authoritative role: strictly determined by public.profiles or public.hotel_managers
    let role = 'customer';
    if (profile?.role === 'admin') {
      role = 'admin';
    } else if (profile?.role === 'manager' || profile?.role === 'hotel_manager' || managerRows.length > 0) {
      role = 'manager';
    } else if (profile?.role === 'pending_manager' || profile?.role === 'pending_approval') {
      role = 'pending_manager';
    } else {
      role = 'customer';
    }

    const assignedHotels = managerRows
      .filter((r) => Boolean(r?.hotel_id))
      .map((r) => ({
        hotelId: r.hotel_id,
        slug: r.hotels?.slug || null,
        name: r.hotels?.name || null,
        isPrimary: Boolean(r.is_primary),
      }));

    let assignedHotel = managerData?.hotels?.slug || managerData?.hotel_id || null;
    let hotelName = managerData?.hotels?.name || null;
    let managerStatus = null;
    let pendingHotelName = null;
    let managerFeedback = null;
    let hotelId = managerData?.hotel_id || null;

    if (role === 'manager' || role === 'hotel_manager') {
      managerStatus = 'approved';
      try {
        localStorage.removeItem('lodgekeys_manager_pending_approval');
        localStorage.removeItem('lodgekeys_pending_approval');
        localStorage.removeItem('pending_approval');
      } catch {}

      if (!assignedHotel && !hotelId) {
        // 1. Try Supabase hotel_applications strictly for applicant_user_id
        try {
          if (isSupabaseConfigured) {
            const { data: appData } = await supabase
              .from('hotel_applications')
              .select('id, name, slug, created_hotel_id, status')
              .eq('applicant_user_id', authUser.id)
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle();

            if (appData) {
              hotelName = appData.name || hotelName;
              if (appData.created_hotel_id) {
                hotelId = appData.created_hotel_id;
                const { data: hData } = await supabase
                  .from('hotels')
                  .select('slug, name')
                  .eq('id', appData.created_hotel_id)
                  .maybeSingle();
                if (hData) {
                  assignedHotel = hData.slug;
                  hotelName = hData.name;
                }
              } else if (appData.slug || appData.name) {
                assignedHotel = appData.slug || appData.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
              }
            }
          }
        } catch (e) {
          console.warn('Notice: fallback application hotel lookup:', e);
        }

        // 2. Try localStorage applications cache
        if (!assignedHotel) {
          try {
            const rawApps = localStorage.getItem('lodgekeys_admin_applications_v1');
            if (rawApps) {
              const apps = JSON.parse(rawApps);
              const userApp = apps.find(a => 
                (a.applicantUserId && a.applicantUserId === authUser.id) ||
                (a.contactEmail && a.contactEmail.toLowerCase() === email.toLowerCase())
              );
              if (userApp) {
                hotelName = userApp.name || hotelName;
                assignedHotel = userApp.slug || (userApp.name ? userApp.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : null);
                hotelId = userApp.createdHotelId || userApp.id;
              }
            }
          } catch {}
        }

        // 3. Try user metadata fallback
        if (!assignedHotel) {
          const metaHotelName = authUser.user_metadata?.hotel_name || authUser.user_metadata?.hotelName;
          const metaHotelSlug = authUser.user_metadata?.hotel_slug || authUser.user_metadata?.hotelSlug;
          if (metaHotelSlug) {
            assignedHotel = metaHotelSlug;
            hotelName = metaHotelName || hotelName;
          } else if (metaHotelName) {
            hotelName = metaHotelName;
            assignedHotel = metaHotelName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
          }
        }

        // 4. Try localStorage assigned hotel fallback
        if (!assignedHotel) {
          try {
            const storedHotel = localStorage.getItem('lodgekeys_manager_assigned_hotel');
            if (storedHotel) {
              assignedHotel = storedHotel;
            }
          } catch {}
        }
      }
    } else if (role === 'pending_manager') {
      managerStatus = 'pending';
      try {
        const { data: appData } = await supabase
          .from('hotel_applications')
          .select('id, name, status, created_at, feedback')
          .eq('applicant_user_id', authUser.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (appData) {
          pendingHotelName = appData.name;
          managerFeedback = appData.feedback;
        }
      } catch (appErr) {
        console.warn('Notice: hotel_applications query warning:', appErr);
      }
    } else if (role === 'customer') {
      try {
        const { data: appData } = await supabase
          .from('hotel_applications')
          .select('id, name, status, created_at, feedback')
          .eq('applicant_user_id', authUser.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (appData) {
          if (appData.status === 'pending') {
            managerStatus = 'pending';
            pendingHotelName = appData.name;
          } else if (appData.status === 'declined' || appData.status === 'rejected') {
            managerStatus = 'declined';
            managerFeedback = appData.feedback;
          }
        }
      } catch (appErr) {
        console.warn('Notice: hotel_applications query warning:', appErr);
      }
    }

    // 4. Fetch user's saved hotels from public.saved_hotels
    let savedHotels = getLocalSavedHotels();
    try {
      const { data: savedRows, error: savedErr } = await supabase
        .from('saved_hotels')
        .select(`
          hotel_id,
          hotels:hotel_id ( slug )
        `)
        .eq('user_id', authUser.id);

      if (!savedErr && savedRows) {
        const dbSaved = savedRows.map((r) => r.hotels?.slug || r.hotel_id);
        savedHotels = Array.from(new Set([...savedHotels, ...dbSaved]));
      }
    } catch { /* non-critical */ }

    const defaultNotifPrefs = {
      bookingConfirmations: true,
      statusUpdates: true,
      accountSecurity: true,
    };
    const metaNotifPrefs = authUser.user_metadata?.notification_preferences;
    const notificationPreferences =
      metaNotifPrefs && typeof metaNotifPrefs === 'object'
        ? { ...defaultNotifPrefs, ...metaNotifPrefs }
        : defaultNotifPrefs;

    return {
      id: authUser.id,
      email,
      fullName,
      phone,
      role,
      initials,
      avatarUrl: profile?.avatar_url || null,
      accountStatus: String(profile?.account_status || 'active').toLowerCase(),
      suspendedReason: profile?.suspended_reason || '',
      assignedHotel,
      assignedHotels,
      hotelSlug: assignedHotel,
      hotelName,
      hotelId,
      managerStatus,
      pendingHotelName,
      managerFeedback,
      createdAt: profile?.created_at || authUser.created_at,
      joinedAt: profile?.created_at || authUser.created_at,
      notificationPreferences,
      savedHotels,
      bookings: [],
    };
  } catch (err) {
    console.error('Failed to fetch user profile:', err);
    throw err;
  }
}

// ─── Provider Component ─────────────────────────────────────────────────────
export function AuthProvider({ children }) {
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState('signin');
  const [selectedAccountType, setSelectedAccountType] = useState('customer');
  const [isLoadingSession, setIsLoadingSession] = useState(true);
  const [sessionError, setSessionError] = useState(null);
  const [initialUrlRecovery] = useState(() =>
    typeof window !== 'undefined'
      ? parseRecoveryUrlState(window.location.search, window.location.hash)
      : { hasRecoveryToken: false, recoveryError: null }
  );
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(
    () => Boolean(initialUrlRecovery.hasRecoveryToken && !initialUrlRecovery.recoveryError)
  );
  const [recoveryUrlError, setRecoveryUrlError] = useState(
    () => initialUrlRecovery.recoveryError || null
  );

  const [guestSavedHotels, setGuestSavedHotels] = useState(() => getLocalSavedHotels());
  const [currentUser, setCurrentUser] = useState(null);

  const isAuthenticated = Boolean(currentUser);
  const userRole = currentUser?.role || null;

  const retrySession = useCallback(async () => {
    setIsLoadingSession(true);
    setSessionError(null);
    try {
      if (isSupabaseConfigured) {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (session?.user) {
          const profile = await fetchUserProfileAndHotel(session.user);
          if (profile?.accountStatus && profile.accountStatus !== 'active') {
            await supabase.auth.signOut();
            setCurrentUser(null);
            setSessionError(formatAccountStatusError(profile));
          } else {
            setCurrentUser(profile);
          }
        } else {
          setCurrentUser(null);
        }
      }
    } catch (err) {
      setSessionError(err.message || 'Failed to verify session profile permissions.');
    } finally {
      setIsLoadingSession(false);
    }
  }, []);

  // 1. Initial Session Check & Realtime Auth State Listener
  useEffect(() => {
    let isMounted = true;

    const initializeAuth = async () => {
      try {
        if (isSupabaseConfigured) {
          const { data: { session }, error } = await supabase.auth.getSession();
          if (error) throw error;

          if (session?.user && isMounted) {
            try {
              const profile = await fetchUserProfileAndHotel(session.user);
              if (isMounted) {
                if (profile?.accountStatus && profile.accountStatus !== 'active') {
                  await supabase.auth.signOut();
                  setCurrentUser(null);
                  setIsPasswordRecovery(false);
                  setSessionError(formatAccountStatusError(profile));
                } else {
                  setCurrentUser(profile);
                  setSessionError(null);
                  if (initialUrlRecovery.hasRecoveryToken && !initialUrlRecovery.recoveryError) {
                    setIsPasswordRecovery(true);
                  }
                }
              }
            } catch (profErr) {
              console.error('Session initialization error loading profile:', profErr);
              if (isMounted) {
                setSessionError(profErr.message || 'Failed to load user permissions from database.');
              }
            }
          } else if (isMounted && initialUrlRecovery.hasRecoveryToken && !initialUrlRecovery.recoveryError) {
            // Recovery hash was present on mount, but Supabase did not establish a session (expired/reused/invalid)
            setIsPasswordRecovery(false);
            setRecoveryUrlError({
              code: 'invalid_recovery_session',
              isExpired: true,
              message:
                'This password recovery link is invalid or has expired. Please request a new recovery email.',
            });
          }
        }
      } catch (err) {
        console.warn('Error verifying Supabase auth session:', err);
      } finally {
        if (isMounted) setIsLoadingSession(false);
      }
    };

    initializeAuth();

    // Subscribe to Supabase Auth state changes across tabs/windows
    let authListener = null;
    if (isSupabaseConfigured) {
      const { data } = supabase.auth.onAuthStateChange(async (event, session) => {
        if (!isMounted) return;

        if (event === 'PASSWORD_RECOVERY') {
          setRecoveryUrlError(null);
          setIsPasswordRecovery(true);
          if (session?.user) {
            try {
              const profile = await fetchUserProfileAndHotel(session.user);
              if (isMounted) {
                if (profile?.accountStatus && profile.accountStatus !== 'active') {
                  await supabase.auth.signOut();
                  setCurrentUser(null);
                  setIsPasswordRecovery(false);
                  setRecoveryUrlError({
                    code: 'account_inactive',
                    isExpired: false,
                    message: formatAccountStatusError(profile),
                  });
                } else {
                  setCurrentUser(profile);
                  setSessionError(null);
                }
              }
            } catch (profErr) {
              console.error('Recovery profile verification error:', profErr);
              if (isMounted) {
                setSessionError(profErr.message || 'Failed to verify user recovery session.');
              }
            }
          }
        } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
          if (session?.user) {
            try {
              const profile = await fetchUserProfileAndHotel(session.user);
              if (isMounted) {
                if (profile?.accountStatus && profile.accountStatus !== 'active') {
                  await supabase.auth.signOut();
                  setCurrentUser(null);
                  setSessionError(formatAccountStatusError(profile));
                } else {
                  setCurrentUser(profile);
                  setSessionError(null);
                }
              }
            } catch (profErr) {
              console.error('Auth state change profile fetch error:', profErr);
              if (isMounted) {
                setSessionError(profErr.message || 'Failed to update user profile permissions.');
              }
            }
          }
        } else if (event === 'SIGNED_OUT') {
          if (isMounted) {
            setCurrentUser(null);
            setSessionError(null);
            setIsPasswordRecovery(false);
          }
        }
      });
      authListener = data.subscription;
    }

    return () => {
      isMounted = false;
      authListener?.unsubscribe();
    };
  }, [initialUrlRecovery]);

  const openAuth = useCallback((mode = 'signin', type = 'customer') => {
    setAuthMode(mode);
    if (type === 'customer' || type === 'hotel_manager') {
      setSelectedAccountType(type);
    }
    setIsAuthOpen(true);
  }, []);

  const closeAuth = useCallback(() => {
    setIsAuthOpen(false);
  }, []);

  // 2. Real Supabase Sign In With Password (do not trim password characters)
  const signIn = useCallback(async (email, password, expectedAccountType = 'customer') => {
    const cleanEmail = (email || '').trim().toLowerCase();
    const rawPassword = typeof password === 'string' ? password : '';

    if (!cleanEmail) return { success: false, error: 'Email address is required.' };
    if (!rawPassword) return { success: false, error: 'Password is required.' };

    if (!isSupabaseConfigured) {
      return {
        success: false,
        error: 'Supabase authentication is not configured. Please define VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
      };
    }

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: rawPassword,
      });

      if (error) {
        return { success: false, error: formatAuthError(error) };
      }

      if (!data?.session || !data?.user) {
        return {
          success: false,
          error: 'No active user session returned. Please check your credentials or confirm your email address.',
        };
      }

      // Retrieve authoritative user profile and manager status
      let profile = null;
      try {
        profile = await fetchUserProfileAndHotel(data.user);
      } catch (profErr) {
        return {
          success: false,
          error: 'Unable to verify account permissions from database: ' + (profErr.message || 'connection error'),
        };
      }

      if (!profile) {
        await supabase.auth.signOut();
        return { success: false, error: 'Unable to retrieve user profile.' };
      }

      if (profile.accountStatus && profile.accountStatus !== 'active') {
        await supabase.auth.signOut();
        setCurrentUser(null);
        return {
          success: false,
          error: formatAccountStatusError(profile),
        };
      }

      // Clear any stale cached pending_approval flag from localStorage upon successful login
      try {
        localStorage.removeItem('lodgekeys_manager_pending_approval');
        localStorage.removeItem('lodgekeys_pending_approval');
        localStorage.removeItem('pending_approval');
      } catch {}

      // Authoritative role evaluation and routing:
      // 1. Platform Administrator: Always lands on Admin Dashboard
      if (profile.role === 'admin') {
        try {
          localStorage.setItem('lodgekeys_user_active_role', 'admin');
        } catch {}
        setCurrentUser(profile);
        return {
          success: true,
          user: profile,
          redirectTo: '/admin/dashboard',
        };
      }

      // 2. Verified Hotel Manager: Lands strictly on Manager Dashboard
      if (profile.role === 'manager' || profile.role === 'hotel_manager') {
        try {
          localStorage.setItem('lodgekeys_user_active_role', 'manager');
          localStorage.removeItem('lodgekeys_manager_pending_approval');
          localStorage.removeItem('lodgekeys_pending_approval');
          localStorage.removeItem('pending_approval');
        } catch {}
        profile.role = 'manager';
        profile.managerStatus = 'approved';
        setCurrentUser(profile);
        return {
          success: true,
          user: profile,
          redirectTo: '/manager/dashboard',
        };
      }

      // 3. Pending Manager Check: Only block manager login when an actual pending application/role exists
      let hasPendingApp = false;
      let pendingHotelTitle = profile.pendingHotelName || '';
      try {
        const { data: appData } = await supabase
          .from('hotel_applications')
          .select('id, name, status, feedback')
          .eq('applicant_user_id', data.user.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (appData && appData.status === 'pending') {
          hasPendingApp = true;
          pendingHotelTitle = appData.name || pendingHotelTitle;
        }
      } catch {}

      const isPending =
        profile.role === 'pending_manager' ||
        profile.role === 'pending_approval' ||
        (hasPendingApp && expectedAccountType === 'hotel_manager');

      if (isPending) {
        await supabase.auth.signOut();
        setCurrentUser(null);
        try {
          localStorage.removeItem('lodgekeys_user_active_role');
        } catch {}

        return {
          success: false,
          isPendingApproval: true,
          hotelName: pendingHotelTitle || 'your property',
          error: 'Your hotel application is still under review. You will receive an email as soon as an administrator approves your account.',
        };
      }

      // 4. Customer or Partner who has verified email but has NOT yet submitted a hotel application
      if (expectedAccountType === 'hotel_manager') {
        if (data.user.user_metadata?.account_type === 'hotel_manager') {
          try {
            localStorage.setItem('lodgekeys_user_active_role', 'customer');
          } catch {}
          setCurrentUser(profile);
          return {
            success: true,
            user: profile,
            requiresHotelApplication: true,
            redirectTo: '/?openApplication=true',
          };
        }

        await supabase.auth.signOut();
        setCurrentUser(null);
        return {
          success: false,
          suggestedAccountType: 'customer',
          error: 'This account is registered as a Customer. Please sign in under Customer, or apply as a Hotel Partner using List Your Hotel.',
        };
      }

      // Customer sign in
      try {
        localStorage.setItem('lodgekeys_user_active_role', 'customer');
      } catch {}
      setCurrentUser(profile);
      return {
        success: true,
        user: profile,
        redirectTo: '/dashboard',
      };
    } catch (err) {
      return { success: false, error: formatAuthError(err) };
    }
  }, []);

  // 3. Real Supabase Registration
  const register = useCallback(async (paramsOrName, emailParam, passwordParam, phoneParam = '') => {
    // Support both object signature { fullName, email, password, phone, accountType, hotelName }
    // and legacy positional arguments (fullName, email, password, phone)
    let fullName = '';
    let email = '';
    let password = '';
    let phone = '';
    let accountType = 'customer';
    let hotelName = '';

    if (typeof paramsOrName === 'object' && paramsOrName !== null) {
      fullName = paramsOrName.fullName || '';
      email = paramsOrName.email || '';
      password = paramsOrName.password || '';
      phone = paramsOrName.phone || '';
      accountType = paramsOrName.accountType || 'customer';
      hotelName = paramsOrName.hotelName || '';
    } else {
      fullName = paramsOrName || '';
      email = emailParam || '';
      password = passwordParam || '';
      phone = phoneParam || '';
    }

    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanName = (fullName || '').trim();
    const cleanPhone = (phone || '').trim();
    const cleanHotelName = (hotelName || '').trim();

    if (!cleanName) return { success: false, error: 'Please enter your full name.' };
    if (!cleanEmail) return { success: false, error: 'Please enter a valid email address.' };
    if (!password || password.length < 6) return { success: false, error: 'Password must be at least 6 characters long.' };

    if (accountType === 'hotel_manager' && !cleanPhone) {
      return { success: false, error: 'Please enter a contact phone number for verification.' };
    }

    if (!isSupabaseConfigured) {
      return {
        success: false,
        error: 'Supabase authentication is not configured. Please define VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
      };
    }

    try {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            full_name: cleanName,
            phone: cleanPhone,
            account_type: accountType,
            hotel_name: cleanHotelName || null,
            applicant_role: accountType === 'hotel_manager' ? 'hotel_manager' : 'customer',
          },
        },
      });

      if (error) {
        return { success: false, error: formatAuthError(error) };
      }

      if (data?.user) {
        // Detect already-registered email masked by Supabase identities
        if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          return {
            success: false,
            error: 'An account with this email address already exists. Please sign in with your password, or use Forgot Password to recover your account.',
          };
        }

        // CASE 1: Authenticated session is present immediately (email confirmation disabled)
        // Hotel applications are submitted exclusively via the authenticated HotelApplicationModal
        // so address, category, and genuine property fields are always supplied cleanly.
        if (data.session) {
          const profile = await fetchUserProfileAndHotel(data.user);
          setCurrentUser(profile);
          return {
            success: true,
            user: profile,
            requiresHotelApplication: accountType === 'hotel_manager',
            redirectTo: accountType === 'hotel_manager' ? '/?openApplication=true' : '/dashboard',
          };
        }

        // CASE 2: No session returned (email confirmation required — do NOT attempt hotel_applications insert)
        return {
          success: true,
          requiresEmailConfirmation: true,
          email: cleanEmail,
          accountType,
          hotelName: cleanHotelName,
          message:
            accountType === 'hotel_manager'
              ? `Account created! A verification link has been sent to ${cleanEmail}. Confirm your email, then sign in to complete and submit your hotel application.`
              : `Registration successful! A verification link has been sent to ${cleanEmail}. Please confirm your email before signing in.`,
        };
      }

      return { success: false, error: 'Registration could not be completed.' };
    } catch (err) {
      return { success: false, error: formatAuthError(err) };
    }
  }, []);

  // 4. Real Supabase Sign Out
  const signOut = useCallback(async () => {
    try {
      localStorage.removeItem('lodgekeys_user_active_role');
      localStorage.removeItem('lodgekeys_manager_assigned_hotel');
    } catch {}
    try {
      if (isSupabaseConfigured) {
        await supabase.auth.signOut();
      }
    } catch (err) {
      console.warn('Supabase sign out error:', err);
    } finally {
      setCurrentUser(null);
    }
  }, []);

  // 4b. Role Switcher (Toggle between Customer & Hotel Manager)
  const switchRole = useCallback(async (newRole = 'hotel_manager', hotelSlug = null) => {
    if (!currentUser) return { success: false, error: 'Not authenticated.' };
    // Only administrators or verified managers may switch roles
    if (currentUser.role !== 'admin' && currentUser.role !== 'hotel_manager' && currentUser.role !== 'manager') {
      return { success: false, error: 'Unauthorized role switch.' };
    }

    try {
      localStorage.setItem('lodgekeys_user_active_role', newRole);
      if (hotelSlug) {
        localStorage.setItem('lodgekeys_manager_assigned_hotel', hotelSlug);
      }
    } catch {}

    setCurrentUser((prev) => {
      if (!prev) return null;
      const targetHotel = hotelSlug || prev.assignedHotel || null;
      return {
        ...prev,
        role: newRole,
        assignedHotel: targetHotel,
        hotelSlug: targetHotel,
      };
    });

    return {
      success: true,
      role: newRole,
      redirectTo: newRole === 'admin' ? '/admin/dashboard' : (newRole === 'hotel_manager' || newRole === 'manager') ? '/manager/dashboard' : '/dashboard',
    };
  }, [currentUser]);

  // 5. Password Reset Recovery Link
  const resetPassword = useCallback(async (email) => {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail) return { success: false, error: 'Please enter your email address.' };

    if (!isSupabaseConfigured) {
      return {
        success: false,
        error: 'Supabase authentication is not configured. Please define VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
      };
    }

    try {
      const redirectTo = getPasswordRecoveryRedirectUrl(
        typeof window !== 'undefined' ? window.location.origin : ''
      );
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo,
      });
      if (error) return { success: false, error: formatAuthError(error) };
      return { success: true };
    } catch (err) {
      return { success: false, error: formatAuthError(err) };
    }
  }, []);

  const clearRecoveryError = useCallback(() => {
    setRecoveryUrlError(null);
  }, []);

  // 5b. Complete Password Recovery using active Supabase PASSWORD_RECOVERY session
  const completePasswordRecovery = useCallback(async (newPassword, confirmPassword) => {
    const validation = validateNewPasswordInput(newPassword, confirmPassword);
    if (!validation.valid) {
      return { success: false, error: validation.error };
    }

    if (!isSupabaseConfigured) {
      return {
        success: false,
        error: 'Supabase authentication is not configured.',
      };
    }

    try {
      const { data: { session }, error: sessErr } = await supabase.auth.getSession();
      if (sessErr || !session?.user) {
        const expiredMsg =
          'Your password recovery session is missing or has expired. Please request a new recovery email.';
        setIsPasswordRecovery(false);
        setRecoveryUrlError({
          code: 'session_missing',
          isExpired: true,
          message: expiredMsg,
        });
        return { success: false, sessionExpired: true, error: expiredMsg };
      }

      const { data, error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        return { success: false, error: formatAuthError(error) };
      }
      if (!data?.user) {
        return {
          success: false,
          error: 'Password update was not confirmed by Supabase. Please request a new recovery link.',
        };
      }

      setIsPasswordRecovery(false);
      setRecoveryUrlError(null);
      try {
        await supabase.auth.signOut();
      } catch {}
      setCurrentUser(null);

      return { success: true };
    } catch (err) {
      return { success: false, error: formatAuthError(err) };
    }
  }, []);

  // 6. Profile Editing (updates public.profiles and auth user metadata)
  const updateProfile = useCallback(async ({ fullName, email, phone, notificationPreferences }) => {
    if (!currentUser) return { success: false, error: 'Not authenticated.' };

    const cleanName = (fullName !== undefined ? fullName : currentUser.fullName).trim();
    const cleanPhone = (phone !== undefined ? phone : currentUser.phone || '').trim();
    const cleanEmail = (email !== undefined ? email : currentUser.email || '').trim().toLowerCase();
    const nextPrefs = notificationPreferences
      ? { ...(currentUser.notificationPreferences || {}), ...notificationPreferences }
      : currentUser.notificationPreferences;

    if (!cleanName) {
      return { success: false, error: 'Full name is required.' };
    }

    if (isSupabaseConfigured) {
      try {
        const updates = {
          full_name: cleanName,
          phone: cleanPhone,
          initials: deriveInitials(cleanName),
          updated_at: new Date().toISOString(),
        };

        const { error: profileErr } = await supabase
          .from('profiles')
          .update(updates)
          .eq('id', currentUser.id);

        if (profileErr) throw profileErr;

        const userUpdatePayload = {
          data: {
            full_name: cleanName,
            phone: cleanPhone,
            ...(nextPrefs ? { notification_preferences: nextPrefs } : {}),
          },
        };

        const emailChanged = Boolean(cleanEmail && cleanEmail !== (currentUser.email || '').toLowerCase());
        if (emailChanged) {
          userUpdatePayload.email = cleanEmail;
        }

        const { error: authUpdateErr } = await supabase.auth.updateUser(userUpdatePayload);
        if (authUpdateErr) throw authUpdateErr;

        const updated = {
          ...currentUser,
          fullName: cleanName,
          phone: cleanPhone,
          initials: updates.initials,
          notificationPreferences: nextPrefs,
        };
        setCurrentUser(updated);
        return { success: true, user: updated, emailChangePending: emailChanged };
      } catch (err) {
        return { success: false, error: formatAuthError(err) };
      }
    }

    return { success: false, error: 'Supabase is not configured.' };
  }, [currentUser]);

  // 7. Password Update (verifies current password before changing)
  const updatePassword = useCallback(async (currentPassword, newPassword) => {
    if (!currentUser) return { success: false, error: 'Not authenticated.' };
    if (!currentPassword) {
      return { success: false, error: 'Please enter your current password.' };
    }
    if (!newPassword || newPassword.length < 6) {
      return { success: false, error: 'New password must be at least 6 characters long.' };
    }

    if (isSupabaseConfigured) {
      try {
        const { error: verifyErr } = await supabase.auth.signInWithPassword({
          email: currentUser.email,
          password: currentPassword,
        });
        if (verifyErr) {
          return { success: false, error: 'Current password is incorrect.' };
        }

        const { error } = await supabase.auth.updateUser({
          password: newPassword,
        });
        if (error) return { success: false, error: formatAuthError(error) };
        return { success: true };
      } catch (err) {
        return { success: false, error: formatAuthError(err) };
      }
    }

    return { success: false, error: 'Supabase is not configured.' };
  }, [currentUser]);

  // 8. Refresh Current User
  const refreshUser = useCallback(async () => {
    if (!currentUser) return;
    if (isSupabaseConfigured) {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const profile = await fetchUserProfileAndHotel(user);
          setCurrentUser(profile);
        }
      } catch (err) {
        console.warn('Failed to refresh user:', err);
      }
    }
  }, [currentUser]);

  // 9. Delete Account (Server-side Auth + PostgreSQL cascade via Edge Function only)
  const deleteAccount = useCallback(async (confirmInput = '', options = {}) => {
    if (!currentUser) return { success: false, error: 'Not authenticated.' };

    if (!ACCOUNT_LIFECYCLE_EDGE_FN_DEPLOYED && options?.edgeFnVerified !== true) {
      return {
        success: false,
        unavailable: true,
        error:
          'Self-service account deletion is currently unavailable until server-side account lifecycle services are deployed.',
      };
    }

    if (!isSupabaseConfigured) {
      return { success: false, error: 'Supabase is not configured.' };
    }

    const trimmedConfirm = String(confirmInput || '').trim();
    if (!trimmedConfirm) {
      return { success: false, error: 'Please type DELETE or enter your current password to confirm.' };
    }

    try {
      if (trimmedConfirm.toUpperCase() !== 'DELETE') {
        const { error: verifyErr } = await supabase.auth.signInWithPassword({
          email: currentUser.email,
          password: trimmedConfirm,
        });
        if (verifyErr) {
          return { success: false, error: 'Confirmation failed. Type DELETE or enter your exact password.' };
        }
      }

      const { data, error } = await supabase.functions.invoke('admin-manage-user', {
        body: {
          action: 'self_delete',
          targetUserId: currentUser.id,
          confirmation: 'DELETE',
        },
      });

      if (error || !data?.success) {
        return {
          success: false,
          error: error?.message || data?.error || 'Permanent account deletion failed on the server.',
        };
      }

      await supabase.auth.signOut();
      setCurrentUser(null);
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error: err?.message || 'Unexpected error during permanent account deletion.',
      };
    }
  }, [currentUser]);

  // 10. Bookings Integration Helper
  const addBookingToUser = useCallback((booking) => {
    if (!currentUser) return;
    setCurrentUser((prev) => ({
      ...prev,
      bookings: [booking, ...(prev?.bookings || [])],
    }));
  }, [currentUser]);

  // 11. Saved Hotels (Favorites) with Database Sync
  const savedHotelIds = useMemo(() => {
    return currentUser ? (currentUser.savedHotels || []) : guestSavedHotels;
  }, [currentUser, guestSavedHotels]);

  const isFavorite = useCallback((hotelOrId) => {
    if (hotelOrId == null) return false;
    const targetId = typeof hotelOrId === 'object' ? hotelOrId.id : hotelOrId;
    const targetSlug = typeof hotelOrId === 'object' ? hotelOrId.slug : null;

    return savedHotelIds.some((item) =>
      String(item) === String(targetId) || (targetSlug && String(item) === String(targetSlug))
    );
  }, [savedHotelIds]);

  const toggleFavorite = useCallback(async (hotelOrId) => {
    if (hotelOrId == null) return;
    const targetId = typeof hotelOrId === 'object' ? (hotelOrId.id ?? hotelOrId.slug) : hotelOrId;
    const targetSlug = typeof hotelOrId === 'object' ? hotelOrId.slug : null;

    const matches = (item) => String(item) === String(targetId) || (targetSlug && String(item) === String(targetSlug));

    if (currentUser) {
      const currentList = currentUser.savedHotels || [];
      const exists = currentList.some(matches);
      const nextList = exists
        ? currentList.filter((item) => !matches(item))
        : [...currentList, targetId];

      setCurrentUser((prev) => (prev ? { ...prev, savedHotels: nextList } : null));

      if (isSupabaseConfigured) {
        try {
          if (exists) {
            await supabase
              .from('saved_hotels')
              .delete()
              .eq('user_id', currentUser.id)
              .eq('hotel_id', targetId);
          } else {
            await supabase
              .from('saved_hotels')
              .insert({ user_id: currentUser.id, hotel_id: targetId })
              .maybeSingle();
          }
        } catch { /* non-critical */ }
      }
    } else {
      setGuestSavedHotels((prev) => {
        const exists = prev.some(matches);
        const nextList = exists
          ? prev.filter((item) => !matches(item))
          : [...prev, targetId];
        saveLocalSavedHotels(nextList);
        return nextList;
      });
    }
  }, [currentUser]);

  const removeFavorite = useCallback(async (hotelOrId) => {
    if (isFavorite(hotelOrId)) {
      await toggleFavorite(hotelOrId);
    }
  }, [isFavorite, toggleFavorite]);

  const value = useMemo(
    () => ({
      currentUser,
      isAuthenticated,
      userRole,
      isAuthOpen,
      authMode,
      selectedAccountType,
      setSelectedAccountType,
      isLoadingSession,
      sessionError,
      isPasswordRecovery,
      recoveryUrlError,
      retrySession,
      openAuth,
      closeAuth,
      setAuthMode,
      signIn,
      register,
      signOut,
      resetPassword,
      completePasswordRecovery,
      clearRecoveryError,
      updateProfile,
      updatePassword,
      refreshUser,
      deleteAccount,
      addBookingToUser,
      savedHotelIds,
      isFavorite,
      toggleFavorite,
      removeFavorite,
      switchRole,
    }),
    [
      currentUser,
      isAuthenticated,
      userRole,
      isAuthOpen,
      authMode,
      selectedAccountType,
      isLoadingSession,
      sessionError,
      isPasswordRecovery,
      recoveryUrlError,
      retrySession,
      openAuth,
      closeAuth,
      signIn,
      register,
      signOut,
      resetPassword,
      completePasswordRecovery,
      clearRecoveryError,
      updateProfile,
      updatePassword,
      refreshUser,
      deleteAccount,
      addBookingToUser,
      savedHotelIds,
      isFavorite,
      toggleFavorite,
      removeFavorite,
      switchRole,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
