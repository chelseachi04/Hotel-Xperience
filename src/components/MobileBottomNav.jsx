import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Home,
  Compass,
  CalendarCheck,
  Heart,
  User,
  LayoutDashboard,
  BedDouble,
  BarChart3,
  Settings,
  Building2,
  ClipboardList,
  Users,
  CreditCard,
  MoreHorizontal,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import './MobileBottomNav.css';

const ADMIN_ROUTE_IDS = new Set([
  'overview',
  'hotels',
  'applications',
  'bookings',
  'users',
  'payments',
  'settings',
]);

export function resolveAdminTabFromPath(pathname = '', search = '') {
  const cleanPath = String(pathname || '').replace(/\/+$/, '');
  if (cleanPath === '/admin' || cleanPath === '/admin/dashboard' || cleanPath === '/admin/overview') {
    const queryTab = new URLSearchParams(search || '').get('tab');
    return queryTab && ADMIN_ROUTE_IDS.has(queryTab) ? queryTab : 'overview';
  }
  if (cleanPath.startsWith('/admin/dashboard/')) {
    const seg = cleanPath.replace('/admin/dashboard/', '').split('/')[0];
    if (ADMIN_ROUTE_IDS.has(seg)) return seg;
  }
  if (cleanPath.startsWith('/admin/')) {
    const seg = cleanPath.replace('/admin/', '').split('/')[0];
    if (seg === 'reservations') return 'bookings';
    if (ADMIN_ROUTE_IDS.has(seg)) return seg;
  }
  return 'overview';
}

export default function MobileBottomNav() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, userRole, openAuth } = useAuth();
  const { pathname, search } = location;

  const [pendingAppsCount, setPendingAppsCount] = useState(0);
  const [adminMoreOpen, setAdminMoreOpen] = useState(false);

  const isManager = pathname.startsWith('/manager');
  const isAdminRoute = pathname.startsWith('/admin');
  const isAdminSession = isAuthenticated && userRole === 'admin';

  // Fetch genuine pending applications count from Supabase for Admin badge (no localStorage or fake counts)
  useEffect(() => {
    let active = true;

    const fetchPendingCount = async () => {
      if (!isAdminRoute || !isAdminSession || !isSupabaseConfigured) {
        if (active) setPendingAppsCount(0);
        return;
      }
      try {
        const { count, error } = await supabase
          .from('hotel_applications')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending');

        if (!error && active && typeof count === 'number') {
          setPendingAppsCount(count);
        }
      } catch {
        // Non-fatal; keep current count cleanly without inventing fake numbers
      }
    };

    const handleAppsUpdated = (e) => {
      if (typeof e?.detail?.pendingCount === 'number') {
        setPendingAppsCount(e.detail.pendingCount);
      } else {
        fetchPendingCount();
      }
    };

    fetchPendingCount();
    window.addEventListener('admin-applications-updated', handleAppsUpdated);
    return () => {
      active = false;
      window.removeEventListener('admin-applications-updated', handleAppsUpdated);
    };
  }, [isAdminRoute, isAdminSession, pathname]);

  // Close admin "More" sheet whenever route changes
  useEffect(() => {
    setAdminMoreOpen(false);
  }, [pathname, search]);

  // Safe navigation for auth-protected customer destinations
  const handleCustomerNav = (targetPath) => {
    if (!isAuthenticated) {
      openAuth('signin');
      return;
    }
    if (userRole === 'admin') {
      navigate('/admin/dashboard');
      return;
    }
    if (userRole === 'manager' || userRole === 'hotel_manager') {
      navigate('/manager/dashboard');
      return;
    }
    navigate(targetPath);
  };

  // 1. Hotel Manager Portal Items
  if (isManager) {
    const managerItems = [
      {
        id: 'overview',
        label: 'Overview',
        icon: LayoutDashboard,
        isActive:
          pathname === '/manager' ||
          pathname === '/manager/dashboard' ||
          pathname === '/manager/overview',
        onClick: () => navigate('/manager/dashboard'),
      },
      {
        id: 'inventory',
        label: 'Inventory',
        icon: BedDouble,
        isActive: pathname.startsWith('/manager/rooms'),
        onClick: () => navigate('/manager/rooms'),
      },
      {
        id: 'bookings',
        label: 'Bookings',
        icon: CalendarCheck,
        isActive: pathname.startsWith('/manager/reservations'),
        onClick: () => navigate('/manager/reservations'),
      },
      {
        id: 'reports',
        label: 'Reports',
        icon: BarChart3,
        isActive: pathname.startsWith('/manager/reports'),
        onClick: () => navigate('/manager/reports'),
      },
      {
        id: 'settings',
        label: 'Settings',
        icon: Settings,
        isActive: pathname.startsWith('/manager/settings'),
        onClick: () => navigate('/manager/settings'),
      },
    ];

    return (
      <nav className="mobile-bottom-nav" aria-label="Hotel Manager mobile navigation">
        <div className="mobile-bottom-nav__inner">
          {managerItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`mobile-bottom-nav__item ${
                  item.isActive ? 'mobile-bottom-nav__item--active' : ''
                }`}
                onClick={item.onClick}
                id={`mobile-nav-mgr-${item.id}`}
                aria-current={item.isActive ? 'page' : undefined}
              >
                <div className="mobile-bottom-nav__icon-wrap">
                  <Icon size={20} strokeWidth={item.isActive ? 2.2 : 1.75} />
                  {item.isActive && <span className="mobile-bottom-nav__dot" />}
                </div>
                <span className="mobile-bottom-nav__label">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    );
  }

  // 2. Administrator Portal Items (all 7 admin sections accessible cleanly)
  if (isAdminRoute) {
    const activeAdminTab = resolveAdminTabFromPath(pathname, search);
    const isMoreSectionActive =
      activeAdminTab === 'users' ||
      activeAdminTab === 'payments' ||
      activeAdminTab === 'settings';

    const navigateAdminTab = (tabId) => {
      setAdminMoreOpen(false);
      navigate(tabId === 'overview' ? '/admin/dashboard' : `/admin/${tabId}`);
    };

    const primaryAdminItems = [
      {
        id: 'overview',
        label: 'Overview',
        icon: LayoutDashboard,
        isActive: activeAdminTab === 'overview',
        onClick: () => navigateAdminTab('overview'),
      },
      {
        id: 'hotels',
        label: 'Hotels',
        icon: Building2,
        isActive: activeAdminTab === 'hotels',
        onClick: () => navigateAdminTab('hotels'),
      },
      {
        id: 'applications',
        label: 'Apps',
        icon: ClipboardList,
        badge: pendingAppsCount > 0 ? (pendingAppsCount > 9 ? '9+' : pendingAppsCount) : null,
        isActive: activeAdminTab === 'applications',
        onClick: () => navigateAdminTab('applications'),
      },
      {
        id: 'bookings',
        label: 'Bookings',
        icon: CalendarCheck,
        isActive: activeAdminTab === 'bookings',
        onClick: () => navigateAdminTab('bookings'),
      },
      {
        id: 'more',
        label: 'More',
        icon: MoreHorizontal,
        isActive: isMoreSectionActive || adminMoreOpen,
        onClick: () => setAdminMoreOpen((prev) => !prev),
      },
    ];

    const secondaryAdminItems = [
      { id: 'users', label: 'Users & Managers', icon: Users },
      { id: 'payments', label: 'Payments & Settlements', icon: CreditCard },
      { id: 'settings', label: 'Platform Settings', icon: Settings },
    ];

    return (
      <>
        {adminMoreOpen && (
          <div
            className="mobile-bottom-nav-backdrop"
            onClick={() => setAdminMoreOpen(false)}
            aria-hidden="true"
          />
        )}

        {adminMoreOpen && (
          <div
            className="mobile-bottom-nav-sheet"
            role="dialog"
            aria-label="More administrator sections"
          >
            <div className="mobile-bottom-nav-sheet__head">
              <span>More Admin Sections</span>
              <button
                type="button"
                className="mobile-bottom-nav-sheet__close"
                onClick={() => setAdminMoreOpen(false)}
                aria-label="Close more sections"
              >
                <X size={16} />
              </button>
            </div>
            <div className="mobile-bottom-nav-sheet__list">
              {secondaryAdminItems.map((item) => {
                const Icon = item.icon;
                const isItemActive = activeAdminTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    id={`mobile-nav-adm-${item.id}`}
                    className={`mobile-bottom-nav-sheet__item ${
                      isItemActive ? 'mobile-bottom-nav-sheet__item--active' : ''
                    }`}
                    onClick={() => navigateAdminTab(item.id)}
                    aria-current={isItemActive ? 'page' : undefined}
                  >
                    <Icon size={18} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <nav className="mobile-bottom-nav" aria-label="Administrator mobile navigation">
          <div className="mobile-bottom-nav__inner">
            {primaryAdminItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`mobile-bottom-nav__item ${
                    item.isActive ? 'mobile-bottom-nav__item--active' : ''
                  }`}
                  onClick={item.onClick}
                  id={`mobile-nav-adm-${item.id}`}
                  aria-current={item.id !== 'more' && item.isActive ? 'page' : undefined}
                  aria-expanded={item.id === 'more' ? adminMoreOpen : undefined}
                >
                  <div className="mobile-bottom-nav__icon-wrap">
                    <Icon size={20} strokeWidth={item.isActive ? 2.2 : 1.75} />
                    {item.badge && (
                      <span className="mobile-bottom-nav__badge" title={`${item.badge} pending`}>
                        {item.badge}
                      </span>
                    )}
                    {item.isActive && <span className="mobile-bottom-nav__dot" />}
                  </div>
                  <span className="mobile-bottom-nav__label">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </>
    );
  }

  // 3. Public Guest / Customer Portal Items
  const isHomeActive = pathname === '/';
  const isExploreActive = pathname === '/explore' || pathname.startsWith('/hotels');
  const isStaysActive =
    pathname.startsWith('/dashboard/bookings') ||
    pathname.startsWith('/customer/dashboard/bookings');
  const isSavedActive =
    pathname.startsWith('/dashboard/saved') ||
    pathname.startsWith('/customer/dashboard/saved');
  const isProfileActive =
    (pathname === '/dashboard' ||
      pathname === '/customer/dashboard' ||
      pathname === '/dashboard/profile' ||
      pathname === '/customer/dashboard/profile' ||
      pathname === '/dashboard/settings' ||
      pathname === '/customer/dashboard/settings' ||
      pathname.startsWith('/dashboard/notifications') ||
      pathname.startsWith('/dashboard/help')) &&
    !isStaysActive &&
    !isSavedActive;

  const guestItems = [
    {
      id: 'home',
      label: 'Home',
      icon: Home,
      isActive: isHomeActive,
      onClick: () => navigate('/'),
    },
    {
      id: 'explore',
      label: 'Explore',
      icon: Compass,
      isActive: isExploreActive,
      onClick: () => navigate('/explore'),
    },
    {
      id: 'stays',
      label: 'My Stay',
      icon: CalendarCheck,
      isActive: isStaysActive,
      onClick: () => handleCustomerNav('/dashboard/bookings'),
    },
    {
      id: 'saved',
      label: 'Saved',
      icon: Heart,
      isActive: isSavedActive,
      onClick: () => handleCustomerNav('/dashboard/saved'),
    },
    {
      id: 'profile',
      label: 'Profile',
      icon: User,
      isActive: isProfileActive,
      onClick: () => handleCustomerNav('/dashboard/profile'),
    },
  ];

  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
      <div className="mobile-bottom-nav__inner">
        {guestItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              className={`mobile-bottom-nav__item ${
                item.isActive ? 'mobile-bottom-nav__item--active' : ''
              }`}
              onClick={item.onClick}
              id={`mobile-nav-${item.id}`}
              aria-current={item.isActive ? 'page' : undefined}
            >
              <div className="mobile-bottom-nav__icon-wrap">
                <Icon size={20} strokeWidth={item.isActive ? 2.2 : 1.75} />
                {item.isActive && <span className="mobile-bottom-nav__dot" />}
              </div>
              <span className="mobile-bottom-nav__label">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
