import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';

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

// ─── Authoritative Profile & Property Fetcher ───────────────────────────────
async function fetchUserProfileAndHotel(authUser) {
  if (!authUser) return null;

  try {
    // 1. Authoritative query from public.profiles
    let { data: profile, error } = await supabase
      .from('profiles')
      .select('id, full_name, email, phone, role, initials, avatar_url, created_at')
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
          .select('id, full_name, email, phone, role, initials, avatar_url, created_at')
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

    // 2. Query public.hotel_managers for property assignment
    let managerData = null;
    try {
      const { data: mgrData } = await supabase
        .from('hotel_managers')
        .select(`
          hotel_id,
          is_primary,
          hotels:hotel_id (
            id,
            slug,
            name
          )
        `)
        .eq('user_id', authUser.id)
        .maybeSingle();
      managerData = mgrData;
    } catch (err) {
      console.warn('Notice: hotel_managers query warning:', err);
    }

    // Server-authoritative role: strictly determined by public.profiles or public.hotel_managers
    let role = 'customer';
    if (profile?.role === 'admin') {
      role = 'admin';
    } else if (profile?.role === 'manager' || profile?.role === 'hotel_manager' || Boolean(managerData)) {
      role = 'manager';
    } else if (profile?.role === 'pending_manager' || profile?.role === 'pending_approval') {
      role = 'pending_manager';
    } else {
      role = 'customer';
    }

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
        // 1. Try Supabase hotel_applications for applicant user or contact email
        try {
          if (isSupabaseConfigured) {
            const { data: appData } = await supabase
              .from('hotel_applications')
              .select('id, name, created_hotel_id, status')
              .or(`applicant_user_id.eq.${authUser.id},contact_email.ilike.${email}`)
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
              } else if (appData.name) {
                assignedHotel = appData.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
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
          .or(`applicant_user_id.eq.${authUser.id},contact_email.ilike.${email}`)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (appData) {
          pendingHotelName = appData.name;
          managerFeedback = appData.feedback;
        } else if (authUser.user_metadata?.hotel_name) {
          pendingHotelName = authUser.user_metadata.hotel_name;
        }
      } catch (appErr) {
        console.warn('Notice: hotel_applications query warning:', appErr);
      }
    } else if (role === 'customer') {
      try {
        const { data: appData } = await supabase
          .from('hotel_applications')
          .select('id, name, status, created_at, feedback')
          .or(`applicant_user_id.eq.${authUser.id},contact_email.ilike.${email}`)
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
        } else if (authUser.user_metadata?.account_type === 'hotel_manager') {
          managerStatus = 'pending';
          pendingHotelName = authUser.user_metadata?.hotel_name || 'Your Hotel';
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

    return {
      id: authUser.id,
      email,
      fullName,
      phone,
      role,
      initials,
      avatarUrl: profile?.avatar_url || null,
      assignedHotel,
      hotelSlug: assignedHotel,
      hotelName,
      hotelId,
      managerStatus,
      pendingHotelName,
      managerFeedback,
      createdAt: profile?.created_at || authUser.created_at,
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
          setCurrentUser(profile);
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
                setCurrentUser(profile);
                setSessionError(null);
              }
            } catch (profErr) {
              console.error('Session initialization error loading profile:', profErr);
              if (isMounted) {
                setSessionError(profErr.message || 'Failed to load user permissions from database.');
              }
            }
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

        if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
          if (session?.user) {
            try {
              const profile = await fetchUserProfileAndHotel(session.user);
              if (isMounted) {
                setCurrentUser(profile);
                setSessionError(null);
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
          }
        }
      });
      authListener = data.subscription;
    }

    return () => {
      isMounted = false;
      authListener?.unsubscribe();
    };
  }, []);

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

  // 2. Real Supabase Sign In With Password
  const signIn = useCallback(async (email, password, expectedAccountType = 'customer') => {
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanPassword = (password || '').trim();

    if (!cleanEmail) return { success: false, error: 'Email address is required.' };
    if (!cleanPassword) return { success: false, error: 'Password is required.' };

    if (!isSupabaseConfigured) {
      return {
        success: false,
        error: 'Supabase authentication is not configured. Please define VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
      };
    }

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: cleanPassword,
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

      // 3. Pending Manager Check: If account is pending review, block entry & notify applicant
      let hasPendingApp = false;
      let pendingHotelTitle = profile.pendingHotelName || '';
      try {
        const { data: appData } = await supabase
          .from('hotel_applications')
          .select('id, name, status, feedback')
          .or(`applicant_user_id.eq.${data.user.id},contact_email.ilike.${cleanEmail}`)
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
        ((profile.role === 'customer' || expectedAccountType === 'hotel_manager') && (hasPendingApp || profile.managerStatus === 'pending'));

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
          error: 'Your manager application is still under review. You will receive an email as soon as an administrator approves your account.',
        };
      }

      // 4. Customer: If user tried to log in on the Hotel Manager tab without an application
      if (expectedAccountType === 'hotel_manager') {
        return {
          success: false,
          suggestedAccountType: 'customer',
          error: 'This account is registered as a Customer. Please sign in under Customer, or apply as a Hotel Partner.',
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

    if (accountType === 'hotel_manager' && !cleanHotelName) {
      return { success: false, error: 'Please enter your hotel or property name.' };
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
            hotel_name: cleanHotelName,
            applicant_role: accountType === 'hotel_manager' ? 'manager' : 'customer',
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

        // If manager registration, ensure application record is created
        if (accountType === 'hotel_manager') {
          try {
            await supabase.from('hotel_applications').insert({
              reference_code: `APP-${Date.now().toString().slice(-6)}`,
              reference_number: `APP-${Date.now().toString().slice(-6)}`,
              name: cleanHotelName,
              owner_name: cleanName,
              contact_email: cleanEmail,
              contact_phone: cleanPhone || '+234 000 0000',
              area: 'Town Centre',
              category: 'Hotel',
              applicant_role: 'manager',
              applicant_user_id: data.user.id,
              status: 'pending',
            });
          } catch (appErr) {
            console.warn('Manager application registration note:', appErr);
          }
        }

        // If registering as a hotel manager, ensure user is not automatically logged in as customer
        if (accountType === 'hotel_manager') {
          try {
            await supabase.auth.signOut();
          } catch {}
          setCurrentUser(null);
          try {
            localStorage.removeItem('lodgekeys_user_active_role');
            localStorage.removeItem('lodgekeys_manager_assigned_hotel');
          } catch {}

          return {
            success: true,
            isPendingApproval: true,
            hotelName: cleanHotelName,
            email: cleanEmail,
            redirectTo: '/',
          };
        }

        // CASE 1: Customer session is present immediately (email confirmation disabled)
        if (data.session) {
          const profile = await fetchUserProfileAndHotel(data.user);
          setCurrentUser(profile);
          return {
            success: true,
            user: profile,
            redirectTo: '/dashboard',
          };
        }

        // CASE 2: No session returned (email confirmation required)
        return {
          success: true,
          requiresEmailConfirmation: true,
          email: cleanEmail,
          accountType,
          hotelName: cleanHotelName,
          message: `Registration successful! A verification link has been sent to ${cleanEmail}. Please confirm your email before signing in.`,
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
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/`,
      });
      if (error) return { success: false, error: formatAuthError(error) };
      return { success: true };
    } catch (err) {
      return { success: false, error: formatAuthError(err) };
    }
  }, []);

  // 6. Profile Editing (updates public.profiles and auth user metadata)
  const updateProfile = useCallback(async ({ fullName, phone }) => {
    if (!currentUser) return { success: false, error: 'Not authenticated.' };

    const cleanName = (fullName !== undefined ? fullName : currentUser.fullName).trim();
    const cleanPhone = (phone !== undefined ? phone : currentUser.phone || '').trim();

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

        // Also update auth user metadata
        await supabase.auth.updateUser({
          data: { full_name: cleanName, phone: cleanPhone },
        });

        const updated = {
          ...currentUser,
          fullName: cleanName,
          phone: cleanPhone,
          initials: updates.initials,
        };
        setCurrentUser(updated);
        return { success: true, user: updated };
      } catch (err) {
        return { success: false, error: formatAuthError(err) };
      }
    }

    return { success: false, error: 'Supabase is not configured.' };
  }, [currentUser]);

  // 7. Password Update
  const updatePassword = useCallback(async (currentPassword, newPassword) => {
    if (!currentUser) return { success: false, error: 'Not authenticated.' };
    if (!newPassword || newPassword.length < 6) {
      return { success: false, error: 'New password must be at least 6 characters long.' };
    }

    if (isSupabaseConfigured) {
      try {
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

  // 9. Delete Account
  const deleteAccount = useCallback(async () => {
    if (!currentUser) return { success: false, error: 'Not authenticated.' };

    if (isSupabaseConfigured) {
      try {
        await supabase.from('profiles').delete().eq('id', currentUser.id);
        await supabase.auth.signOut();
      } catch (err) {
        console.warn('Error deleting profile:', err);
      }
    }

    setCurrentUser(null);
    return { success: true };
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
      retrySession,
      openAuth,
      closeAuth,
      setAuthMode,
      signIn,
      register,
      signOut,
      resetPassword,
      updateProfile,
      updatePassword,
      refreshUser,
      deleteAccount,
      addBookingToUser,
      savedHotelIds,
      isFavorite,
      toggleFavorite,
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
      retrySession,
      openAuth,
      closeAuth,
      signIn,
      register,
      signOut,
      resetPassword,
      updateProfile,
      updatePassword,
      refreshUser,
      deleteAccount,
      addBookingToUser,
      savedHotelIds,
      isFavorite,
      toggleFavorite,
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
