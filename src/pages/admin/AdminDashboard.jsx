import { useState, useEffect, useMemo, useCallback } from 'react';
import { useLocation, useNavigate, useParams, Link } from 'react-router-dom';
import {
  LayoutDashboard,
  Building2,
  ClipboardList,
  CalendarCheck,
  Users,
  CreditCard,
  Settings,
  Bell,
  Search,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Eye,
  LogOut,
  ArrowLeft,
  ChevronRight,
  Clock,
  FileText,
  AlertCircle,
  UserCheck,
  Check,
  X,
  Mail,
  Phone,
  MapPin,
  BedDouble,
  RefreshCw,
  SlidersHorizontal,
  Menu,
  Star,
  Plus,
  Trash2,
  RotateCcw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useNotifications } from '../../context/NotificationContext';
import { supabase, isSupabaseConfigured } from '../../lib/supabaseClient';
import { hotelService } from '../../services/hotelService';
import {
  applicationService,
  SAFE_APPROVAL_MIGRATION_004_APPLIED,
} from '../../services/applicationService';
import { userService, normalizeCanonicalRole } from '../../services/userService';
import { adminService, DEFAULT_PLATFORM_SETTINGS } from '../../services/adminService';
import { resolveAdminTabFromPath } from '../../components/MobileBottomNav';
import ThemeToggle from '../../components/ThemeToggle';
import logoImg from '../../assets/logo.jpg';
import './AdminDashboard.css';

// ─── Navigation Definitions ─────────────────────────────────────────────────
const ADMIN_NAV = [
  { id: 'overview',     icon: LayoutDashboard, label: 'Overview' },
  { id: 'hotels',       icon: Building2,       label: 'Hotels' },
  { id: 'applications', icon: ClipboardList,   label: 'Applications', badge: true },
  { id: 'bookings',     icon: CalendarCheck,   label: 'Bookings' },
  { id: 'users',        icon: Users,           label: 'Users & Managers' },
  { id: 'payments',     icon: CreditCard,      label: 'Payments' },
  { id: 'settings',     icon: Settings,        label: 'Settings' },
];

const APPLICATION_DOC_SLOTS = [
  { key: 'businessRegDoc', label: 'Business / CAC Registration' },
  { key: 'operatingPermitDoc', label: 'Hospitality / Operating Permit' },
  { key: 'fireSafetyDoc', label: 'Fire Safety Clearance' },
  { key: 'proofOfOwnershipDoc', label: 'Proof of Ownership / Lease' },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────
function fmtNGN(num) {
  if (num === null || num === undefined || Number.isNaN(Number(num))) return '—';
  return '₦' + Number(num).toLocaleString('en-NG');
}

function fmtDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return iso;
  }
}

function getRelativeTime(iso) {
  if (!iso) return '';
  const diffMin = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function getHotelLifecycleMeta(hotel) {
  if (hotel.isDeleted) {
    return { label: 'Archived', tagClass: 'adm-hotel-status-tag--archived' };
  }
  if (hotel.isDelisted) {
    return { label: 'Delisted', tagClass: 'adm-hotel-status-tag--delisted' };
  }
  if (!hotel.isPublished) {
    return { label: 'Unpublished Draft', tagClass: 'adm-hotel-status-tag--draft' };
  }
  return { label: 'Published Live', tagClass: 'adm-hotel-status-tag--active' };
}

function getApplicationDocuments(app) {
  if (!app) return [];
  return APPLICATION_DOC_SLOTS
    .map((slot) => ({ ...slot, path: app[slot.key] }))
    .filter((doc) => typeof doc.path === 'string' && doc.path.trim().length > 0);
}

// ─── Main Component ──────────────────────────────────────────────────────────
export default function AdminDashboard() {
  const { currentUser, isAuthenticated, userRole, signOut, openAuth } = useAuth();
  const { setActiveReceipt } = useNotifications();
  const location = useLocation();
  const navigate = useNavigate();
  const { tab } = useParams();

  const isAdmin = isAuthenticated && userRole === 'admin';

  // Authoritatively derive active admin section from React Router location/params/query
  const activeSection = useMemo(() => {
    if (tab && ADMIN_NAV.some((n) => n.id === tab)) return tab;
    return resolveAdminTabFromPath(location.pathname, location.search);
  }, [tab, location.pathname, location.search]);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Authoritative Supabase Data States
  const [applications, setApplications] = useState([]);
  const [adminHotels, setAdminHotels] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [bookingsList, setBookingsList] = useState([]);
  const [financials, setFinancials] = useState({ payments: [], settlements: [] });
  const [auditFeed, setAuditFeed] = useState([]);
  const [notificationsList, setNotificationsList] = useState([]);
  const [platformSettings, setPlatformSettings] = useState({
    ...DEFAULT_PLATFORM_SETTINGS,
    isPersisted: false,
    updatedAt: null,
  });

  // Loading & Error States
  const [isLoadingApps, setIsLoadingApps] = useState(false);
  const [isLoadingHotels, setIsLoadingHotels] = useState(false);
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);
  const [isLoadingBookings, setIsLoadingBookings] = useState(false);
  const [isLoadingFinancials, setIsLoadingFinancials] = useState(false);
  const [isLoadingAudit, setIsLoadingAudit] = useState(false);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [sectionErrors, setSectionErrors] = useState({});

  const clearSectionError = useCallback((sectionKey) => {
    setSectionErrors((prev) => {
      if (!prev[sectionKey]) return prev;
      const next = { ...prev };
      delete next[sectionKey];
      return next;
    });
  }, []);

  const setSectionError = useCallback((sectionKey, message) => {
    setSectionErrors((prev) => ({
      ...prev,
      [sectionKey]: message || 'Unexpected database error.',
    }));
  }, []);

  // Toast Notification System
  const [activeToast, setActiveToast] = useState(null);
  const showToast = useCallback((msg, type = 'success') => {
    setActiveToast({ msg, type });
    setTimeout(() => setActiveToast(null), 4500);
  }, []);

  const toast = useMemo(
    () => ({
      error: (msg) => showToast(msg, 'error'),
      success: (msg) => showToast(msg, 'success'),
      warning: (msg) => showToast(msg, 'warning'),
      info: (msg) => showToast(msg, 'info'),
    }),
    [showToast]
  );

  // Header Notifications & Profile Dropdowns
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  // Application Review / Decline State
  const [viewAppModal, setViewAppModal] = useState(null);
  const [approveFeedback, setApproveFeedback] = useState('');
  const [declineModalApp, setDeclineModalApp] = useState(null);
  const [declineReason, setDeclineReason] = useState('');
  const [appActionLoadingId, setAppActionLoadingId] = useState(null);
  const [signingDocKey, setSigningDocKey] = useState(null);

  // Hotel Lifecycle & Room Inventory Modal State
  const [hotelActionLoadingId, setHotelActionLoadingId] = useState(null);
  const [inventoryHotelId, setInventoryHotelId] = useState(null);
  const [newCategoryForm, setNewCategoryForm] = useState({
    name: '',
    baseRateNightly: '',
    maxGuests: 2,
    bedConfiguration: '',
    roomSize: '',
    description: '',
  });
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [syncInputs, setSyncInputs] = useState({});
  const [syncingCategoryId, setSyncingCategoryId] = useState(null);
  const [updatingRoomId, setUpdatingRoomId] = useState(null);

  // User Role & Multi-Hotel Assignment Modals
  const [userRoleModal, setUserRoleModal] = useState(null);
  const [selectedNewRole, setSelectedNewRole] = useState('customer');
  const [isUpdatingRole, setIsUpdatingRole] = useState(false);
  const [manageHotelsUserId, setManageHotelsUserId] = useState(null);
  const [assignHotelId, setAssignHotelId] = useState('');
  const [assignAsPrimary, setAssignAsPrimary] = useState(false);
  const [isMutatingManagerHotel, setIsMutatingManagerHotel] = useState(false);

  // Filters
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingHotelFilter, setBookingHotelFilter] = useState('all');
  const [bookingStatusFilter, setBookingStatusFilter] = useState('all');
  const [appFilter, setAppFilter] = useState('all');
  const [hotelFilter, setHotelFilter] = useState('all');
  const [hotelSearch, setHotelSearch] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');

  // Close mobile drawer and header popovers cleanly on route transition
  useEffect(() => {
    setMobileMenuOpen(false);
    setShowNotifications(false);
    setShowProfileMenu(false);
  }, [location.pathname, location.search]);

  // Role Guard: Strictly role === 'admin'
  useEffect(() => {
    if (!isAuthenticated) {
      openAuth('signin');
      return;
    }
    if (userRole === 'hotel_manager' || userRole === 'manager') {
      navigate('/manager/dashboard', { replace: true });
      return;
    }
    if (userRole !== 'admin') {
      navigate('/dashboard', { replace: true });
      return;
    }
  }, [isAuthenticated, userRole, openAuth, navigate]);

  // Data Loaders (Authoritative Supabase, per-section error clearing on success)
  const loadApplications = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoadingApps(true);
    try {
      const data = await applicationService.getApplicationsAsync();
      setApplications(data);
      clearSectionError('applications');
      const pendingCount = data.filter((a) => a?.status === 'pending').length;
      window.dispatchEvent(
        new CustomEvent('admin-applications-updated', { detail: { pendingCount } })
      );
    } catch (err) {
      setSectionError('applications', err.message);
      toast.error(`Applications load failed: ${err.message}`);
    } finally {
      setIsLoadingApps(false);
    }
  }, [isAdmin, toast, clearSectionError, setSectionError]);

  const loadHotels = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoadingHotels(true);
    try {
      const data = await hotelService.getAdminHotelsAsync();
      setAdminHotels(data);
      clearSectionError('hotels');
    } catch (err) {
      setSectionError('hotels', err.message);
      toast.error(`Hotels load failed: ${err.message}`);
    } finally {
      setIsLoadingHotels(false);
    }
  }, [isAdmin, toast, clearSectionError, setSectionError]);

  const refreshUsers = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoadingUsers(true);
    try {
      const users = await userService.getUsersAsync();
      setUsersList(users);
      clearSectionError('users');
    } catch (err) {
      setSectionError('users', err.message);
      toast.error(`Users load failed: ${err.message}`);
    } finally {
      setIsLoadingUsers(false);
    }
  }, [isAdmin, toast, clearSectionError, setSectionError]);

  const loadBookings = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoadingBookings(true);
    try {
      const data = await adminService.getBookingsAsync();
      setBookingsList(data);
      clearSectionError('bookings');
    } catch (err) {
      setSectionError('bookings', err.message);
      toast.error(`Bookings load failed: ${err.message}`);
    } finally {
      setIsLoadingBookings(false);
    }
  }, [isAdmin, toast, clearSectionError, setSectionError]);

  const loadFinancials = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoadingFinancials(true);
    try {
      const data = await adminService.getFinancialsAsync();
      setFinancials(data);
      clearSectionError('financials');
    } catch (err) {
      setSectionError('financials', err.message);
      toast.error(`Payments load failed: ${err.message}`);
    } finally {
      setIsLoadingFinancials(false);
    }
  }, [isAdmin, toast, clearSectionError, setSectionError]);

  const loadAuditLogs = useCallback(async () => {
    if (!isAdmin) return;
    setIsLoadingAudit(true);
    try {
      const logs = await adminService.getAuditLogsAsync(30);
      setAuditFeed(logs);
      clearSectionError('audit');
    } catch (err) {
      setSectionError('audit', err.message);
      toast.error(`Audit logs load failed: ${err.message}`);
    } finally {
      setIsLoadingAudit(false);
    }
  }, [isAdmin, toast, clearSectionError, setSectionError]);

  const loadNotifications = useCallback(async () => {
    if (!isAdmin || !currentUser?.id) return;
    try {
      const notifs = await adminService.getNotificationsAsync(currentUser.id);
      setNotificationsList(notifs);
    } catch (err) {
      console.warn('Notifications load warning:', err.message);
    }
  }, [isAdmin, currentUser?.id]);

  const loadSettings = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const settings = await adminService.getPlatformSettingsAsync();
      setPlatformSettings(settings);
      clearSectionError('settings');
    } catch (err) {
      setSectionError('settings', err.message);
      toast.error(`Settings load failed: ${err.message}`);
    }
  }, [isAdmin, toast, clearSectionError, setSectionError]);

  const loadAllAdminData = useCallback(async () => {
    if (!isAdmin) return;
    setSectionErrors({});
    await Promise.all([
      loadApplications(),
      loadHotels(),
      refreshUsers(),
      loadBookings(),
      loadFinancials(),
      loadAuditLogs(),
      loadNotifications(),
      loadSettings(),
    ]);
  }, [
    isAdmin,
    loadApplications,
    loadHotels,
    refreshUsers,
    loadBookings,
    loadFinancials,
    loadAuditLogs,
    loadNotifications,
    loadSettings,
  ]);

  useEffect(() => {
    if (!isAdmin) return;
    loadAllAdminData();
  }, [isAdmin, loadAllAdminData]);

  // Selective Admin Realtime sync for externally submitted applications, bookings, and admin notifications
  useEffect(() => {
    if (!isSupabaseConfigured || !isAdmin || !currentUser?.id) return;

    let appsTimer = null;
    let bookingsTimer = null;
    let notifsTimer = null;

    const scheduleReload = (timerKey) => {
      if (timerKey === 'apps') {
        clearTimeout(appsTimer);
        appsTimer = setTimeout(() => { loadApplications(); }, 250);
      } else if (timerKey === 'bookings') {
        clearTimeout(bookingsTimer);
        bookingsTimer = setTimeout(() => { loadBookings(); }, 250);
      } else if (timerKey === 'notifs') {
        clearTimeout(notifsTimer);
        notifsTimer = setTimeout(() => { loadNotifications(); }, 250);
      }
    };

    const channel = supabase
      .channel(`admin-portal-live-${currentUser.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'hotel_applications' },
        () => scheduleReload('apps')
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bookings' },
        () => scheduleReload('bookings')
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${currentUser.id}`,
        },
        () => scheduleReload('notifs')
      )
      .subscribe();

    return () => {
      clearTimeout(appsTimer);
      clearTimeout(bookingsTimer);
      clearTimeout(notifsTimer);
      supabase.removeChannel(channel);
    };
  }, [isAdmin, currentUser?.id, loadApplications, loadBookings, loadNotifications]);

  // Derived Hotel / User Modal Targets (kept synced with refreshed arrays)
  const inventoryHotel = useMemo(
    () => adminHotels.find((h) => h.id === inventoryHotelId) || null,
    [adminHotels, inventoryHotelId]
  );

  const manageHotelsUser = useMemo(
    () => usersList.find((u) => u.id === manageHotelsUserId) || null,
    [usersList, manageHotelsUserId]
  );

  const openInventoryModal = (hotel) => {
    if (!hotel) return;
    const nextInputs = {};
    (hotel.roomCategories || []).forEach((cat) => {
      const catRooms = (hotel.physicalRooms || []).filter((r) => r.categoryId === cat.id);
      const defaultPrefix =
        cat.name
          .replace(/[^a-zA-Z0-9]+/g, '')
          .slice(0, 3)
          .toUpperCase() || 'RM';
      nextInputs[cat.id] = {
        desiredCount: catRooms.length,
        prefix: `${defaultPrefix}-`,
      };
    });
    setSyncInputs(nextInputs);
    setInventoryHotelId(hotel.id);
  };

  // Booking counts mapped by customer_id
  const bookingCountByUser = useMemo(() => {
    const counts = new Map();
    bookingsList.forEach((b) => {
      if (!b?.customerId) return;
      counts.set(b.customerId, (counts.get(b.customerId) || 0) + 1);
    });
    return counts;
  }, [bookingsList]);

  // Filtered Reservations
  const filteredReservations = useMemo(() => {
    return bookingsList.filter((res) => {
      if (!res) return false;
      if (bookingHotelFilter !== 'all' && res.hotelSlug !== bookingHotelFilter) {
        return false;
      }
      if (bookingStatusFilter !== 'all' && res.status !== bookingStatusFilter) {
        return false;
      }
      if (bookingSearch.trim()) {
        const q = bookingSearch.toLowerCase();
        const refMatch = (res.id || '').toLowerCase().includes(q);
        const guestMatch = (res.guestName || '').toLowerCase().includes(q);
        const emailMatch = (res.guestEmail || '').toLowerCase().includes(q);
        const hotelMatch = (res.hotelName || '').toLowerCase().includes(q);
        const roomMatch = (res.room || '').toLowerCase().includes(q);
        if (!refMatch && !guestMatch && !emailMatch && !hotelMatch && !roomMatch) return false;
      }
      return true;
    });
  }, [bookingsList, bookingHotelFilter, bookingStatusFilter, bookingSearch]);

  // Filtered Applications
  const filteredApplications = useMemo(() => {
    return applications.filter((app) => {
      if (!app) return false;
      if (appFilter === 'all') return true;
      if (appFilter === 'declined' || appFilter === 'rejected') {
        return app.status === 'declined' || app.status === 'rejected';
      }
      return app.status === appFilter;
    });
  }, [applications, appFilter]);

  // Filtered Hotels
  const filteredHotels = useMemo(() => {
    return adminHotels.filter((h) => {
      if (!h) return false;
      if (hotelFilter === 'all' && h.isDeleted) return false;
      if (hotelFilter === 'published' && (h.isDeleted || h.isDelisted || !h.isPublished)) return false;
      if (hotelFilter === 'unpublished' && (h.isDeleted || h.isDelisted || h.isPublished)) return false;
      if (hotelFilter === 'delisted' && (h.isDeleted || !h.isDelisted)) return false;
      if (hotelFilter === 'archived' && !h.isDeleted) return false;

      if (hotelSearch.trim()) {
        const q = hotelSearch.toLowerCase();
        const name = (h.name || '').toLowerCase();
        const area = (h.area || '').toLowerCase();
        const slug = (h.slug || '').toLowerCase();
        if (!name.includes(q) && !area.includes(q) && !slug.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [adminHotels, hotelFilter, hotelSearch]);

  // Filtered Users
  const filteredUsers = useMemo(() => {
    return usersList.filter((u) => {
      if (!u) return false;
      const uRole = normalizeCanonicalRole(u.role);
      if (userRoleFilter !== 'all' && uRole !== normalizeCanonicalRole(userRoleFilter)) {
        return false;
      }
      if (userSearch.trim()) {
        const q = userSearch.toLowerCase();
        const fullName = (u.fullName || '').toLowerCase();
        const email = (u.email || '').toLowerCase();
        if (!fullName.includes(q) && !email.includes(q)) return false;
      }
      return true;
    });
  }, [usersList, userRoleFilter, userSearch]);

  // KPI Metrics (Strictly Real DB Counts)
  const publishedHotelsCount = useMemo(
    () => adminHotels.filter((h) => h && !h.isDeleted && !h.isDelisted && h.isPublished).length,
    [adminHotels]
  );
  const unpublishedDraftsCount = useMemo(
    () => adminHotels.filter((h) => h && !h.isDeleted && !h.isDelisted && !h.isPublished).length,
    [adminHotels]
  );
  const pendingAppsCount = useMemo(
    () => applications.filter((a) => a?.status === 'pending').length,
    [applications]
  );
  const registeredGuestsCount = useMemo(
    () => usersList.filter((u) => u?.role === 'customer').length,
    [usersList]
  );
  const unreadNotificationsCount = useMemo(
    () => notificationsList.filter((n) => !n.isRead).length,
    [notificationsList]
  );

  // Genuine Monthly Booking Activity derived from public.bookings
  const monthlyBookingStats = useMemo(() => {
    if (!bookingsList.length) return [];

    const now = new Date();
    const buckets = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      buckets.push({
        key,
        month: d.toLocaleDateString('en-US', { month: 'short' }),
        count: 0,
        volume: 0,
      });
    }

    const bucketMap = new Map(buckets.map((b) => [b.key, b]));
    bookingsList.forEach((b) => {
      if (!b?.createdAt) return;
      const d = new Date(b.createdAt);
      if (Number.isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const bucket = bucketMap.get(key);
      if (bucket) {
        bucket.count += 1;
        if (b.status !== 'cancelled') {
          bucket.volume += Number(b.total) || 0;
        }
      }
    });

    const maxCount = Math.max(...buckets.map((b) => b.count), 1);
    return buckets.map((b) => ({
      ...b,
      height: b.count > 0 ? Math.max(14, Math.round((b.count / maxCount) * 100)) : 4,
    }));
  }, [bookingsList]);

  // Genuine Financial Totals from public.payments and public.settlements
  const paymentSummary = useMemo(() => {
    const validPayments = (financials.payments || []).filter(
      (p) => p.paymentStatus !== 'failed' && p.paymentStatus !== 'refunded'
    );
    const totalPaymentsVolume = validPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const totalCommissionRecorded = validPayments.reduce(
      (sum, p) => sum + (Number(p.commissionAmount) || 0),
      0
    );
    const settledAmount = (financials.settlements || [])
      .filter((s) => s.settlementStatus === 'completed')
      .reduce((sum, s) => sum + (Number(s.netDisbursed) || 0), 0);
    const pendingSettlementAmount = (financials.settlements || [])
      .filter((s) => s.settlementStatus === 'pending' || s.settlementStatus === 'processing')
      .reduce((sum, s) => sum + (Number(s.netDisbursed) || 0), 0);

    return {
      totalPaymentsVolume,
      totalCommissionRecorded,
      settledAmount,
      pendingSettlementAmount,
    };
  }, [financials]);

  // ─── Actions ───────────────────────────────────────────────────────────────

  const handleNavClick = (navId) => {
    setMobileMenuOpen(false);
    setShowNotifications(false);
    setShowProfileMenu(false);
    navigate(navId === 'overview' ? '/admin/dashboard' : `/admin/${navId}`);
  };

  // View Private Document via Signed URL
  const handleViewDocument = async (docPath, slotKey) => {
    setSigningDocKey(slotKey);
    try {
      const signedUrl = await applicationService.getDocumentSignedUrlAsync(docPath);
      window.open(signedUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast.error(`Could not open document: ${err.message}`);
    } finally {
      setSigningDocKey(null);
    }
  };

  // Approve Hotel Application (guarded until migration 20261204000004 is applied in production)
  const handleApproveApplication = async (app, feedback = '') => {
    if (!SAFE_APPROVAL_MIGRATION_004_APPLIED) {
      toast.error(
        'Hotel approvals are disabled until migration 20261204000004_harden_admin_approval_and_audit_security.sql is applied to production.'
      );
      return;
    }
    if (!app?.id) return;
    setAppActionLoadingId(app.id);
    try {
      const rpcRes = await applicationService.approveApplicationAsync(
        app.id,
        feedback || approveFeedback || '',
        app
      );

      await Promise.all([
        loadApplications(),
        loadHotels(),
        refreshUsers(),
        loadAuditLogs(),
        loadNotifications(),
      ]);

      const pubNote =
        rpcRes?.isPublished === false
          ? ' Created as Unpublished Draft until genuine room categories and physical rooms are configured.'
          : '';
      const emailNote = rpcRes?.emailWarning ? ` (Email warning: ${rpcRes.emailWarning})` : '';

      toast.success(`"${app.name}" approved.${pubNote}${emailNote}`);
      setApproveFeedback('');
      if (viewAppModal?.id === app.id) setViewAppModal(null);
    } catch (err) {
      console.error('Approval failed:', err);
      toast.error(`Approval failed: ${err.message}`);
    } finally {
      setAppActionLoadingId(null);
    }
  };

  // Open Decline Modal
  const openDeclineModal = (app) => {
    setDeclineModalApp(app);
    setDeclineReason('');
  };

  // Confirm Decline Application (strictly via reject_hotel_application RPC -> 'declined')
  const handleConfirmDecline = async () => {
    if (!declineModalApp?.id) return;
    const reason = declineReason.trim() || 'Application does not meet current verification requirements.';
    setAppActionLoadingId(declineModalApp.id);

    try {
      const rpcRes = await applicationService.rejectApplicationAsync(
        declineModalApp.id,
        reason,
        declineModalApp
      );

      await Promise.all([loadApplications(), loadAuditLogs(), loadNotifications()]);

      const emailNote = rpcRes?.emailWarning ? ` (Email warning: ${rpcRes.emailWarning})` : '';
      toast.warning(`Application for "${declineModalApp.name}" declined.${emailNote}`);
      setDeclineModalApp(null);
      if (viewAppModal?.id === declineModalApp.id) setViewAppModal(null);
    } catch (err) {
      console.error('Decline failed:', err);
      toast.error(`Decline failed: ${err.message}`);
    } finally {
      setAppActionLoadingId(null);
    }
  };

  // Hotel Lifecycle Actions
  const handleTogglePublished = async (hotel) => {
    const nextPublished = !hotel.isPublished;
    if (nextPublished && (hotel.activeCategoriesCount === 0 || hotel.roomsAvailable === 0)) {
      toast.warning(
        `Publishing "${hotel.name}" without active room categories and physical rooms means guests still cannot book until inventory is added.`
      );
    }
    setHotelActionLoadingId(hotel.id);
    try {
      await hotelService.setPublishedAsync(hotel.id, nextPublished);
      await Promise.all([loadHotels(), loadAuditLogs()]);
      toast.success(
        `"${hotel.name}" is now ${nextPublished ? 'published live' : 'moved to Unpublished Draft'}.`
      );
    } catch (err) {
      toast.error(`Publication update failed: ${err.message}`);
    } finally {
      setHotelActionLoadingId(null);
    }
  };

  const handleToggleDelist = async (hotel) => {
    const nextState = !hotel.isDelisted;
    setHotelActionLoadingId(hotel.id);
    try {
      await hotelService.setAdminDelistedAsync(hotel.id, nextState);
      await Promise.all([loadHotels(), loadAuditLogs()]);
      toast.success(
        `"${hotel.name}" has been ${nextState ? 'delisted from public search' : 're-listed'}.`
      );
    } catch (err) {
      toast.error(`Delist update failed: ${err.message}`);
    } finally {
      setHotelActionLoadingId(null);
    }
  };

  const handleArchiveOrRestoreHotel = async (hotel) => {
    setHotelActionLoadingId(hotel.id);
    try {
      if (hotel.isDeleted) {
        await hotelService.restoreHotelAsync(hotel.id);
        toast.success(`"${hotel.name}" restored from archive.`);
      } else {
        await hotelService.softDeleteHotelAsync(hotel.id);
        toast.warning(`"${hotel.name}" archived (soft-deleted).`);
      }
      await Promise.all([loadHotels(), loadAuditLogs()]);
    } catch (err) {
      toast.error(`Property archive action failed: ${err.message}`);
    } finally {
      setHotelActionLoadingId(null);
    }
  };

  // Room Category Creation & Physical Room Sync
  const handleCreateCategory = async (e) => {
    e.preventDefault();
    if (!inventoryHotel) return;
    setIsSavingCategory(true);
    try {
      await hotelService.saveAdminRoomCategoryAsync(inventoryHotel.id, newCategoryForm);
      setNewCategoryForm({
        name: '',
        baseRateNightly: '',
        maxGuests: 2,
        bedConfiguration: '',
        roomSize: '',
        description: '',
      });
      await loadHotels();
      toast.success('Room category saved to Supabase.');
    } catch (err) {
      toast.error(`Failed saving category: ${err.message}`);
    } finally {
      setIsSavingCategory(false);
    }
  };

  const handleSyncCategoryRooms = async (category) => {
    if (!inventoryHotel || !category) return;
    const cfg = syncInputs[category.id] || { desiredCount: 0, prefix: 'RM-' };
    setSyncingCategoryId(category.id);
    try {
      const res = await hotelService.syncAdminCategoryRoomsAsync(
        inventoryHotel.id,
        category.id,
        cfg.desiredCount,
        cfg.prefix
      );
      await loadHotels();
      toast.success(
        `Synced physical rooms for "${category.name}" (${res?.totalRooms ?? cfg.desiredCount} rooms in category).`
      );
    } catch (err) {
      toast.error(`Room sync failed: ${err.message}`);
    } finally {
      setSyncingCategoryId(null);
    }
  };

  const handleUpdateRoomStatus = async (roomId, nextStatus) => {
    setUpdatingRoomId(roomId);
    try {
      await hotelService.updateAdminRoomStatusAsync(roomId, nextStatus);
      await loadHotels();
      toast.success(`Physical room updated to "${nextStatus.replace('_', ' ')}".`);
    } catch (err) {
      toast.error(`Room status update failed: ${err.message}`);
    } finally {
      setUpdatingRoomId(null);
    }
  };

  // User Role Modal Actions
  const openUserRoleModal = (user) => {
    if (!user) return;
    setUserRoleModal(user);
    setSelectedNewRole(normalizeCanonicalRole(user.role));
  };

  const handleSaveUserRole = async () => {
    if (!userRoleModal?.id) {
      toast.error('Invalid user record: missing account ID.');
      return;
    }

    setIsUpdatingRole(true);
    try {
      const result = await userService.updateUserRoleAsync(userRoleModal.id, selectedNewRole);
      if (!result.success) {
        toast.error(result.error?.message || 'Failed to update role in database.');
        return;
      }

      await Promise.all([refreshUsers(), loadAuditLogs()]);
      toast.success(`Role updated to "${result.role}" for ${userRoleModal.fullName || userRoleModal.email}.`);
      setUserRoleModal(null);
    } catch (err) {
      toast.error(err.message || 'Failed to update role in database.');
    } finally {
      setIsUpdatingRole(false);
    }
  };

  // Multi-Hotel Manager Assignment Modal Actions
  const openManageHotelsModal = (user) => {
    if (!user) return;
    setManageHotelsUserId(user.id);
    setAssignHotelId('');
    setAssignAsPrimary((user.assignedHotels || []).length === 0);
  };

  const handleAssignHotelToUser = async (e) => {
    e.preventDefault();
    if (!manageHotelsUser || !assignHotelId) {
      toast.error('Select a property to assign.');
      return;
    }
    setIsMutatingManagerHotel(true);
    try {
      await userService.assignManagerHotelAsync(manageHotelsUser.id, assignHotelId, {
        isPrimary: assignAsPrimary,
      });
      await Promise.all([refreshUsers(), loadHotels(), loadAuditLogs()]);
      setAssignHotelId('');
      setAssignAsPrimary(false);
      toast.success('Hotel assignment saved.');
    } catch (err) {
      toast.error(`Hotel assignment failed: ${err.message}`);
    } finally {
      setIsMutatingManagerHotel(false);
    }
  };

  const handleSetPrimaryHotel = async (userId, hotelId) => {
    setIsMutatingManagerHotel(true);
    try {
      await userService.setPrimaryManagerHotelAsync(userId, hotelId);
      await Promise.all([refreshUsers(), loadHotels(), loadAuditLogs()]);
      toast.success('Primary hotel updated.');
    } catch (err) {
      toast.error(`Failed setting primary hotel: ${err.message}`);
    } finally {
      setIsMutatingManagerHotel(false);
    }
  };

  const handleRemoveAssignedHotel = async (userId, hotelId) => {
    setIsMutatingManagerHotel(true);
    try {
      await userService.removeManagerHotelAsync(userId, hotelId);
      await Promise.all([refreshUsers(), loadHotels(), loadAuditLogs()]);
      toast.warning('Hotel assignment removed.');
    } catch (err) {
      toast.error(`Failed removing assignment: ${err.message}`);
    } finally {
      setIsMutatingManagerHotel(false);
    }
  };

  // Settings Submit
  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setIsSavingSettings(true);
    try {
      const saved = await adminService.savePlatformSettingsAsync(platformSettings, currentUser?.id);
      setPlatformSettings(saved);
      await loadAuditLogs();
      toast.success('Platform configuration saved to Supabase.');
    } catch (err) {
      toast.error(`Settings save failed: ${err.message}`);
    } finally {
      setIsSavingSettings(false);
    }
  };

  // Notifications Actions
  const handleMarkNotificationRead = async (notif) => {
    if (!notif || notif.isRead) return;
    try {
      await adminService.markNotificationReadAsync(notif.id);
      setNotificationsList((prev) =>
        prev.map((n) => (n.id === notif.id ? { ...n, isRead: true, readAt: new Date().toISOString() } : n))
      );
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleMarkAllRead = async () => {
    if (!currentUser?.id || unreadNotificationsCount === 0) return;
    try {
      await adminService.markAllNotificationsReadAsync(currentUser.id);
      setNotificationsList((prev) =>
        prev.map((n) => ({ ...n, isRead: true, readAt: n.readAt || new Date().toISOString() }))
      );
    } catch (err) {
      toast.error(err.message);
    }
  };

  // View Receipt for a real reservation
  const handleViewReceipt = (res) => {
    const allocNums = Array.isArray(res.roomNumbers) ? res.roomNumbers : [];
    const roomsCount = Number(res.roomsCount) || Math.max(1, allocNums.length);
    const nights = Number(res.nights) || 1;
    const guestsCount = Number(res.guestsCount) || 1;
    const roomLabel =
      allocNums.length > 1
        ? `Rooms ${allocNums.join(', ')}`
        : allocNums.length === 1
        ? `Room ${allocNums[0]}`
        : res.room || 'Unassigned';
    const roomPriceNumeric =
      Number(res.nightlyRate) ||
      Math.round((Number(res.total) || 0) / Math.max(nights * roomsCount, 1));

    setActiveReceipt({
      id: res.id,
      bookingRef: res.bookingRef || res.id,
      hotelName: res.hotelName,
      hotelSlug: res.hotelSlug,
      roomName: res.roomTier,
      roomNumber: roomLabel,
      allocatedRoomNumbers: allocNums,
      roomPriceNumeric,
      addOnsTotal: Number(res.addOnsTotal) || 0,
      guest: {
        fullName: res.guestName,
        email: res.guestEmail || 'Not provided',
        phone: res.guestPhone || 'Not provided',
      },
      dates: {
        arrival: res.arrival,
        departure: res.departure,
        nights,
        roomsCount,
        guests: res.guestsDisplay || `${guestsCount} Guest${guestsCount > 1 ? 's' : ''}`,
      },
      pricing: {
        total: res.total,
        nightlyRate: roomPriceNumeric,
      },
      totalAmount: res.total,
      paymentMethod: res.paymentMethod || 'hotel',
      timestamp: res.createdAt,
      status: res.status,
    });
  };

  if (!isAdmin) {
    return null;
  }

  return (
    <div className="adm">
      {/* Toast */}
      {activeToast && (
        <div className={`adm-toast adm-toast--${activeToast.type}`}>
          {activeToast.type === 'success' && <CheckCircle2 size={17} />}
          {activeToast.type === 'warning' && <AlertCircle size={17} />}
          {activeToast.type === 'error' && <XCircle size={17} />}
          <span>{activeToast.msg}</span>
        </div>
      )}

      {/* Mobile Sidebar Backdrop */}
      <div
        className={`adm-sidebar-backdrop ${mobileMenuOpen ? 'adm-sidebar-backdrop--open' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
        aria-hidden="true"
      />

      {/* Deep Green Sidebar */}
      <aside className={`adm-sidebar ${mobileMenuOpen ? 'adm-sidebar--open' : ''}`}>
        <div className="adm-sidebar__top flex flex-col gap-1">
          <div className="adm-sidebar__brand">
            <div className="adm-sidebar__brand-row">
              <Link to="/" className="adm-sidebar__logo" onClick={() => setMobileMenuOpen(false)}>
                <img src={logoImg} alt="HOTEL XPERIENCE" className="adm-sidebar__logo-img" />
                <span>HOTEL XPERIENCE</span>
              </Link>
              <button
                type="button"
                className="adm-sidebar__close-btn"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close menu"
              >
                <X size={18} />
              </button>
            </div>
            <span className="adm-sidebar__portal-tag">ADMINISTRATOR PORTAL</span>
          </div>

          <nav className="adm-sidebar__nav" aria-label="Admin Navigation">
            {ADMIN_NAV.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  id={`adm-nav-${item.id}`}
                  className={`adm-nav-item ${isActive ? 'adm-nav-item--active' : ''}`}
                  onClick={() => handleNavClick(item.id)}
                >
                  <Icon size={18} strokeWidth={isActive ? 2 : 1.75} />
                  <span>{item.label}</span>
                  {item.id === 'applications' && pendingAppsCount > 0 && (
                    <span className="adm-nav-badge" title={`${pendingAppsCount} pending reviews`}>
                      {pendingAppsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="adm-sidebar__footer mt-auto pt-6 border-t border-white/10 pb-6 px-4">
          <Link to="/" className="adm-sidebar__footer-link" onClick={() => setMobileMenuOpen(false)}>
            <ArrowLeft size={16} />
            <span>Back to HOTEL XPERIENCE</span>
          </Link>
          <button
            className="adm-sidebar__footer-link adm-sidebar__footer-link--danger"
            onClick={() => {
              signOut();
              navigate('/');
            }}
          >
            <LogOut size={16} />
            <span>Log Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Canvas */}
      <div className="adm-canvas">
        <header className="adm-header">
          <div className="adm-header__left">
            <button
              type="button"
              className="adm-header__menu-btn"
              onClick={() => {
                setShowNotifications(false);
                setShowProfileMenu(false);
                setMobileMenuOpen((prev) => !prev);
              }}
              aria-label={mobileMenuOpen ? 'Close sidebar menu' : 'Open sidebar menu'}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
            <div className="adm-header__title-wrap">
              <h1 className="adm-header__title">
                <span className="adm-header__title-prefix">Administrator portal</span>
                <span className="adm-header__title-tag">
                  {' '}· {ADMIN_NAV.find((n) => n.id === activeSection)?.label || 'Overview'}
                </span>
              </h1>
            </div>
          </div>

          <div className="adm-header__right">
            <ThemeToggle />
            {/* Admin Real Notifications Bell */}
            <div className="adm-header__bell-wrapper">
              <button
                type="button"
                className="adm-header__bell-btn"
                aria-label="Admin Notifications"
                aria-expanded={showNotifications}
                onClick={() => {
                  setShowProfileMenu(false);
                  setShowNotifications((prev) => !prev);
                }}
              >
                <Bell size={18} />
                {(unreadNotificationsCount > 0 || pendingAppsCount > 0) && (
                  <span className="adm-header__bell-indicator" />
                )}
              </button>

              {showNotifications && (
                <div className="adm-notifications-menu" role="dialog" aria-label="Notifications">
                  <div className="adm-notifications-menu__head">
                    <h4>Notifications</h4>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span className="adm-badge-sm">{unreadNotificationsCount} unread</span>
                      {unreadNotificationsCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllRead}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            color: 'var(--adm-forest-primary)',
                            cursor: 'pointer',
                          }}
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="adm-notifications-menu__list">
                    {notificationsList.length === 0 ? (
                      <div style={{ padding: '16px', fontSize: '12.5px', color: 'var(--adm-text-subtle)', textAlign: 'center' }}>
                        No notifications recorded for your account yet.
                      </div>
                    ) : (
                      notificationsList.slice(0, 8).map((notif) => (
                        <div
                          key={notif.id}
                          className="adm-notif-item"
                          onClick={() => handleMarkNotificationRead(notif)}
                          style={{
                            cursor: notif.isRead ? 'default' : 'pointer',
                            opacity: notif.isRead ? 0.72 : 1,
                          }}
                        >
                          <div
                            className="adm-notif-item__dot"
                            style={{ opacity: notif.isRead ? 0.25 : 1 }}
                          />
                          <div className="adm-notif-item__content">
                            <p style={{ fontWeight: notif.isRead ? 400 : 600 }}>{notif.title}</p>
                            <p>{notif.message}</p>
                            <span>{getRelativeTime(notif.createdAt)}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Interactive Admin Profile / Avatar Control */}
            <div className="adm-header__user-wrapper">
              <button
                type="button"
                className="adm-header__user adm-header__user-btn"
                title={currentUser?.email || 'Administrator'}
                aria-label="Administrator account menu"
                aria-expanded={showProfileMenu}
                onClick={() => {
                  setShowNotifications(false);
                  setShowProfileMenu((prev) => !prev);
                }}
              >
                <div className="adm-header__avatar">
                  {currentUser?.initials || 'AD'}
                </div>
                <div className="adm-header__user-info">
                  <span className="adm-header__user-name">{currentUser?.fullName || 'Administrator'}</span>
                  <span className="adm-header__user-role">Platform Lead</span>
                </div>
              </button>

              {showProfileMenu && (
                <div className="adm-profile-menu" role="dialog" aria-label="Administrator profile menu">
                  <div className="adm-profile-menu__head">
                    <strong>{currentUser?.fullName || 'Administrator'}</strong>
                    <span>{currentUser?.email || 'Platform Lead'}</span>
                  </div>
                  <div className="adm-profile-menu__actions">
                    <button
                      type="button"
                      className="adm-profile-menu__item"
                      onClick={() => handleNavClick('settings')}
                    >
                      <Settings size={15} />
                      <span>Platform Settings</span>
                    </button>
                    <Link
                      to="/"
                      className="adm-profile-menu__item"
                      onClick={() => setShowProfileMenu(false)}
                    >
                      <ArrowLeft size={15} />
                      <span>Back to HOTEL XPERIENCE</span>
                    </Link>
                    <button
                      type="button"
                      className="adm-profile-menu__item adm-profile-menu__item--danger"
                      onClick={() => {
                        setShowProfileMenu(false);
                        signOut();
                        navigate('/');
                      }}
                    >
                      <LogOut size={15} />
                      <span>Log Out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="adm-main">
          {Object.keys(sectionErrors).length > 0 && (
            <div className="adm-error-banner" role="alert">
              <div className="adm-error-banner__text">
                {Object.entries(sectionErrors).map(([key, msg]) => (
                  <div key={key}>
                    <strong>{key}:</strong> {msg}
                  </div>
                ))}
              </div>
              <div className="adm-error-banner__actions">
                <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={loadAllAdminData}>
                  Retry Sync
                </button>
                <button
                  type="button"
                  className="adm-btn adm-btn--ghost adm-btn--sm"
                  onClick={() => setSectionErrors({})}
                  aria-label="Dismiss warnings"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          {/* SECTION: OVERVIEW */}
          {activeSection === 'overview' && (
            <div className="adm-overview-view">
              <div className="adm-hero">
                <span className="adm-hero__tag">ADMINISTRATOR</span>
                <h2 className="adm-hero__heading">A clear view of HOTEL XPERIENCE.</h2>
                <p className="adm-hero__sub">
                  Live database metrics across properties, applications, reservations, and platform activity.
                </p>
              </div>

              <div className="adm-kpi-grid">
                <div
                  className="adm-kpi-card"
                  onClick={() => handleNavClick('hotels')}
                  role="button"
                  tabIndex={0}
                >
                  <div className="adm-kpi-card__header">
                    <span className="adm-kpi-card__label">Published Hotels</span>
                    <div className="adm-kpi-card__icon-box">
                      <Building2 size={19} />
                    </div>
                  </div>
                  <div className="adm-kpi-card__number">{publishedHotelsCount}</div>
                  <div className="adm-kpi-card__footer">
                    <span className="adm-kpi-card__sub">
                      {unpublishedDraftsCount > 0
                        ? `${unpublishedDraftsCount} unpublished draft(s)`
                        : 'Live on public catalog'}
                    </span>
                    <ChevronRight size={15} className="adm-kpi-card__arrow" />
                  </div>
                </div>

                <div
                  className="adm-kpi-card adm-kpi-card--highlight"
                  onClick={() => handleNavClick('applications')}
                  role="button"
                  tabIndex={0}
                >
                  <div className="adm-kpi-card__header">
                    <span className="adm-kpi-card__label">Pending Applications</span>
                    <div className="adm-kpi-card__icon-box adm-kpi-card__icon-box--gold">
                      <ClipboardList size={19} />
                    </div>
                  </div>
                  <div className="adm-kpi-card__number">{pendingAppsCount}</div>
                  <div className="adm-kpi-card__footer">
                    <span className="adm-kpi-card__sub">Awaiting onboarding review</span>
                    <ChevronRight size={15} className="adm-kpi-card__arrow" />
                  </div>
                </div>

                <div
                  className="adm-kpi-card"
                  onClick={() => handleNavClick('bookings')}
                  role="button"
                  tabIndex={0}
                >
                  <div className="adm-kpi-card__header">
                    <span className="adm-kpi-card__label">Total Reservations</span>
                    <div className="adm-kpi-card__icon-box">
                      <CalendarCheck size={19} />
                    </div>
                  </div>
                  <div className="adm-kpi-card__number">{bookingsList.length}</div>
                  <div className="adm-kpi-card__footer">
                    <span className="adm-kpi-card__sub">Verified database bookings</span>
                    <ChevronRight size={15} className="adm-kpi-card__arrow" />
                  </div>
                </div>

                <div
                  className="adm-kpi-card"
                  onClick={() => handleNavClick('users')}
                  role="button"
                  tabIndex={0}
                >
                  <div className="adm-kpi-card__header">
                    <span className="adm-kpi-card__label">Registered Guests</span>
                    <div className="adm-kpi-card__icon-box">
                      <Users size={19} />
                    </div>
                  </div>
                  <div className="adm-kpi-card__number">{registeredGuestsCount}</div>
                  <div className="adm-kpi-card__footer">
                    <span className="adm-kpi-card__sub">Customer profiles</span>
                    <ChevronRight size={15} className="adm-kpi-card__arrow" />
                  </div>
                </div>
              </div>

              <div className="adm-analytics-grid">
                <div className="adm-card adm-card--chart">
                  <div className="adm-card__header">
                    <div>
                      <h3 className="adm-card__title">Platform Booking Activity</h3>
                      <p className="adm-card__subtitle">Last 6 months from public.bookings</p>
                    </div>
                    <div className="adm-chart-legend">
                      <span className="adm-chart-dot" />
                      <span>Monthly Bookings</span>
                    </div>
                  </div>

                  <div className="adm-chart-container">
                    {monthlyBookingStats.length === 0 ? (
                      <div className="adm-chart-empty">
                        <CalendarCheck size={24} style={{ opacity: 0.45 }} />
                        <span>No verified reservations have been recorded yet.</span>
                      </div>
                    ) : (
                      <div className="adm-chart-bars">
                        {monthlyBookingStats.map((stat) => (
                          <div key={stat.key} className="adm-chart-col">
                            <div className="adm-chart-tooltip">
                              <strong>{stat.count} bookings</strong>
                              <span>{fmtNGN(stat.volume)}</span>
                            </div>
                            <div className="adm-chart-bar" style={{ height: `${stat.height}%` }} />
                            <span className="adm-chart-month">{stat.month}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="adm-card adm-card--feed">
                  <div className="adm-card__header">
                    <div>
                      <h3 className="adm-card__title">Audit Activity Feed</h3>
                      <p className="adm-card__subtitle">Authoritative public.audit_logs</p>
                    </div>
                    <button
                      className="adm-card-refresh-btn"
                      onClick={loadAuditLogs}
                      disabled={isLoadingAudit}
                      title="Refresh Audit Logs"
                    >
                      <RefreshCw size={14} className={isLoadingAudit ? 'adm-spin' : ''} />
                    </button>
                  </div>

                  <div className="adm-activity-feed">
                    {auditFeed.length === 0 ? (
                      <div style={{ padding: '20px 8px', fontSize: '12.5px', color: 'var(--adm-text-subtle)', textAlign: 'center' }}>
                        No audit log events recorded yet.
                      </div>
                    ) : (
                      auditFeed.slice(0, 8).map((act) => (
                        <div key={act.id} className="adm-activity-row">
                          <div className={`adm-activity-icon adm-activity-icon--${act.type || 'generic'}`}>
                            {act.type === 'application' && <ClipboardList size={14} />}
                            {act.type === 'booking' && <CalendarCheck size={14} />}
                            {act.type === 'user' && <UserCheck size={14} />}
                            {act.type === 'payout' && <CreditCard size={14} />}
                            {act.type === 'hotel' && <Building2 size={14} />}
                            {!['application', 'booking', 'user', 'payout', 'hotel'].includes(act.type) && (
                              <Clock size={14} />
                            )}
                          </div>
                          <div className="adm-activity-info">
                            <p className="adm-activity-text">{act.text}</p>
                            <span className="adm-activity-time">{getRelativeTime(act.time)}</span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <div className="adm-card adm-overview-table-card">
                <div className="adm-card__header">
                  <div>
                    <h3 className="adm-card__title">Recent Platform Reservations</h3>
                    <p className="adm-card__subtitle">Latest bookings across all properties</p>
                  </div>
                  <button
                    className="adm-btn adm-btn--ghost adm-btn--sm"
                    onClick={() => handleNavClick('bookings')}
                  >
                    <span>View All ({bookingsList.length})</span>
                    <ChevronRight size={14} />
                  </button>
                </div>

                <div className="adm-table-wrapper adm-desktop-table">
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>Reference / Guest</th>
                        <th>Hotel & Room(s)</th>
                        <th>Dates</th>
                        <th>Status</th>
                        <th>Payment / Total</th>
                        <th className="adm-th--actions">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bookingsList.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="adm-table-empty">
                            No verified reservations found in the database yet.
                          </td>
                        </tr>
                      ) : (
                        bookingsList.slice(0, 5).map((res) => (
                          <tr key={res.uuid || res.id}>
                            <td>
                              <div className="adm-cell-primary">{res.guestName}</div>
                              <div className="adm-cell-code">{res.bookingRef}</div>
                            </td>
                            <td>
                              <div className="adm-cell-hotel">{res.hotelName}</div>
                              <div className="adm-cell-room">
                                {res.roomTier} ({res.roomsCount > 1 ? `Rooms ${res.room}` : `Rm ${res.room}`})
                              </div>
                            </td>
                            <td>
                              <div className="adm-cell-date">{fmtDate(res.arrival)}</div>
                              <div className="adm-cell-sub">
                                to {fmtDate(res.departure)} ({res.nights}n)
                              </div>
                            </td>
                            <td>
                              <span className={`adm-badge adm-badge--${res.status}`}>
                                {String(res.status || '').replace(/_/g, ' ')}
                              </span>
                            </td>
                            <td>
                              <div className="adm-cell-price">{fmtNGN(res.total)}</div>
                              <div className="adm-cell-sub">
                                {res.paymentMethod} · {res.paymentStatus}
                              </div>
                            </td>
                            <td className="adm-td--actions">
                              <button
                                className="adm-btn-action adm-btn-action--receipt"
                                onClick={() => handleViewReceipt(res)}
                                title="View Guest Receipt Slip"
                              >
                                <FileText size={14} />
                                <span>Receipt</span>
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards: Overview Recent Reservations */}
                <div className="adm-mobile-cards">
                  {bookingsList.length === 0 ? (
                    <div className="adm-mobile-cards__empty">
                      No verified reservations found in the database yet.
                    </div>
                  ) : (
                    bookingsList.slice(0, 5).map((res) => (
                      <div key={res.uuid || res.id} className="adm-mobile-card">
                        <div className="adm-mobile-card__top">
                          <div>
                            <div className="adm-cell-primary">{res.guestName}</div>
                            <div className="adm-cell-code">{res.bookingRef}</div>
                          </div>
                          <span className={`adm-badge adm-badge--${res.status}`}>
                            {String(res.status || '').replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="adm-mobile-card__meta">
                          <div>
                            <span className="adm-mobile-card__label">Property</span>
                            <div className="adm-cell-hotel">{res.hotelName}</div>
                            <div className="adm-cell-room">
                              {res.roomTier} ({res.roomsCount > 1 ? `Rooms ${res.room}` : `Rm ${res.room}`})
                            </div>
                          </div>
                          <div>
                            <span className="adm-mobile-card__label">Stay Dates</span>
                            <div className="adm-cell-date">{fmtDate(res.arrival)} → {fmtDate(res.departure)}</div>
                            <div className="adm-cell-sub">{res.nights} night(s)</div>
                          </div>
                        </div>
                        <div className="adm-mobile-card__foot">
                          <div>
                            <div className="adm-cell-price">{fmtNGN(res.total)}</div>
                            <div className="adm-cell-sub">{res.paymentMethod} · {res.paymentStatus}</div>
                          </div>
                          <button
                            type="button"
                            className="adm-btn-action adm-btn-action--receipt"
                            onClick={() => handleViewReceipt(res)}
                          >
                            <FileText size={14} />
                            <span>Receipt</span>
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SECTION: HOTELS */}
          {activeSection === 'hotels' && (
            <div className="adm-section-view">
              <div className="adm-section-header">
                <div>
                  <h2 className="adm-section-title">Hotel Directory & Inventory</h2>
                  <p className="adm-section-subtitle">
                    Manage all properties (published, unpublished drafts, delisted, and archived) and configure genuine room inventory.
                  </p>
                </div>
                <div className="adm-section-header__actions">
                  <div className="adm-search-input-wrap">
                    <Search size={15} />
                    <input
                      type="text"
                      placeholder="Filter by name, slug, or area..."
                      value={hotelSearch}
                      onChange={(e) => setHotelSearch(e.target.value)}
                    />
                  </div>
                  <select
                    className="adm-select"
                    value={hotelFilter}
                    onChange={(e) => setHotelFilter(e.target.value)}
                  >
                    <option value="all">Active (Non-Archived)</option>
                    <option value="published">Published Live</option>
                    <option value="unpublished">Unpublished Drafts</option>
                    <option value="delisted">Delisted</option>
                    <option value="archived">Archived / Deleted</option>
                    <option value="everything">All Including Archived</option>
                  </select>
                  <button
                    className="adm-btn adm-btn--ghost adm-btn--sm"
                    onClick={loadHotels}
                    disabled={isLoadingHotels}
                    title="Refresh Hotels"
                  >
                    <RefreshCw size={14} className={isLoadingHotels ? 'adm-spin' : ''} />
                  </button>
                </div>
              </div>

              {filteredHotels.length === 0 ? (
                <div className="adm-empty-state">
                  <Building2 size={36} className="adm-empty-icon" />
                  <h3>No properties match this filter</h3>
                  <p>Approved properties or matching hotels in Supabase will appear here.</p>
                </div>
              ) : (
                <div className="adm-hotels-grid">
                  {filteredHotels.map((hotel) => {
                    const statusMeta = getHotelLifecycleMeta(hotel);
                    const isBusy = hotelActionLoadingId === hotel.id;

                    return (
                      <div
                        key={hotel.id}
                        className={`adm-hotel-card ${hotel.isDelisted || hotel.isDeleted ? 'adm-hotel-card--delisted' : ''}`}
                      >
                        <div className="adm-hotel-card__media">
                          {hotel.image ? (
                            <img src={hotel.image} alt={hotel.name} />
                          ) : (
                            <div className="adm-hotel-card__placeholder">
                              <Building2 size={28} />
                              <span>No property photo</span>
                            </div>
                          )}
                          <span className={`adm-hotel-status-tag ${statusMeta.tagClass}`}>
                            {statusMeta.label}
                          </span>
                          {hotel.badge && <span className="adm-hotel-badge-tag">{hotel.badge}</span>}
                        </div>

                        <div className="adm-hotel-card__body">
                          <div className="adm-hotel-card__location">
                            <MapPin size={13} />
                            <span>{hotel.location || (hotel.area ? `${hotel.area} · Abraka` : 'Abraka')}</span>
                          </div>
                          <h4 className="adm-hotel-card__title">{hotel.name}</h4>
                          <p className="adm-hotel-card__desc">
                            {hotel.tagline || hotel.description || 'No property description provided yet.'}
                          </p>

                          <div className="adm-hotel-card__specs">
                            <div className="adm-spec-item">
                              <span className="adm-spec-label">Rate from</span>
                              <span className="adm-spec-val">
                                {hotel.startingRate !== null ? fmtNGN(hotel.startingRate) : 'Not set'}
                              </span>
                            </div>
                            <div className="adm-spec-item">
                              <span className="adm-spec-label">Rating</span>
                              <span className="adm-spec-val">
                                {hotel.rating !== null
                                  ? `★ ${hotel.rating}${hotel.reviewsCount ? ` (${hotel.reviewsCount})` : ''}`
                                  : 'Unrated'}
                              </span>
                            </div>
                            <div className="adm-spec-item">
                              <span className="adm-spec-label">Inventory</span>
                              <span className="adm-spec-val">
                                {hotel.roomsAvailable}/{hotel.totalRoomsCount} units · {hotel.totalCategoriesCount} cat.
                              </span>
                            </div>
                          </div>

                          {hotel.managers.length > 0 && (
                            <div className="adm-manager-chips" style={{ marginBottom: '10px' }}>
                              {hotel.managers.map((m) => (
                                <span
                                  key={m.userId}
                                  className={`adm-manager-chip ${m.isPrimary ? 'adm-manager-chip--primary' : ''}`}
                                >
                                  {m.isPrimary && <Star size={11} />}
                                  <span>{m.fullName}</span>
                                </span>
                              ))}
                            </div>
                          )}

                          <div className="adm-hotel-card__actions" style={{ flexWrap: 'wrap' }}>
                            <button
                              className="adm-btn adm-btn--ghost adm-btn--sm"
                              onClick={() => openInventoryModal(hotel)}
                              disabled={isBusy}
                            >
                              <BedDouble size={14} />
                              <span>Manage Rooms</span>
                            </button>

                            {!hotel.isDeleted && (
                              <>
                                <button
                                  className={`adm-btn adm-btn--sm ${hotel.isPublished ? 'adm-btn--ghost' : 'adm-btn--primary'}`}
                                  onClick={() => handleTogglePublished(hotel)}
                                  disabled={isBusy}
                                >
                                  <CheckCircle2 size={14} />
                                  <span>{hotel.isPublished ? 'Unpublish' : 'Publish'}</span>
                                </button>

                                <button
                                  className={`adm-btn adm-btn--sm ${hotel.isDelisted ? 'adm-btn--primary' : 'adm-btn--outline-danger'}`}
                                  onClick={() => handleToggleDelist(hotel)}
                                  disabled={isBusy}
                                >
                                  <XCircle size={14} />
                                  <span>{hotel.isDelisted ? 'Re-list' : 'Delist'}</span>
                                </button>
                              </>
                            )}

                            <button
                              className="adm-btn adm-btn--ghost adm-btn--sm"
                              onClick={() => handleArchiveOrRestoreHotel(hotel)}
                              disabled={isBusy}
                              title={hotel.isDeleted ? 'Restore from archive' : 'Soft-delete / archive property'}
                            >
                              {hotel.isDeleted ? <RotateCcw size={14} /> : <Trash2 size={14} />}
                              <span>{hotel.isDeleted ? 'Restore' : 'Archive'}</span>
                            </button>

                            {hotel.isPublished && !hotel.isDelisted && !hotel.isDeleted && (
                              <Link
                                to={`/hotels/${hotel.slug}`}
                                className="adm-btn adm-btn--ghost adm-btn--sm"
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <ExternalLink size={14} />
                                <span>Public Page</span>
                              </Link>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* SECTION: APPLICATIONS */}
          {activeSection === 'applications' && (
            <div className="adm-section-view">
              <div className="adm-section-header">
                <div>
                  <h2 className="adm-section-title">Hotel Onboarding Applications</h2>
                  <p className="adm-section-subtitle">
                    Verify authentic property submissions, inspect private documents via signed URLs, and run atomic approval/decline RPCs.
                  </p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    className="adm-btn adm-btn--ghost adm-btn--sm"
                    onClick={loadApplications}
                    disabled={isLoadingApps}
                    title="Refresh Applications from Supabase"
                  >
                    <RefreshCw size={14} className={isLoadingApps ? 'adm-spin' : ''} />
                    <span>{isLoadingApps ? 'Syncing...' : 'Refresh'}</span>
                  </button>
                  <div className="adm-filter-pills">
                    {['all', 'pending', 'approved', 'declined'].map((filterKey) => (
                      <button
                        key={filterKey}
                        className={`adm-filter-pill ${appFilter === filterKey ? 'adm-filter-pill--active' : ''}`}
                        onClick={() => setAppFilter(filterKey)}
                      >
                        <span>
                          {filterKey === 'all' ? 'All Applications' : filterKey.charAt(0).toUpperCase() + filterKey.slice(1)}
                        </span>
                        <span className="adm-filter-pill__count">
                          {filterKey === 'all'
                            ? applications.length
                            : filterKey === 'declined'
                            ? applications.filter((a) => a && (a.status === 'declined' || a.status === 'rejected')).length
                            : applications.filter((a) => a && a.status === filterKey).length}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {!SAFE_APPROVAL_MIGRATION_004_APPLIED && (
                <div
                  className="adm-error-banner"
                  role="status"
                  style={{ background: '#fffbeb', borderColor: '#fde68a', color: '#92400e', marginBottom: '4px' }}
                >
                  <span>
                    <strong>Approvals paused for safety:</strong> Hotel approval is disabled until corrective migration{' '}
                    <code>20261204000004_harden_admin_approval_and_audit_security.sql</code> is applied to production (prevents automatic placeholder rooms, fake 5.0 ratings, and automatic publishing).
                  </span>
                </div>
              )}

              <div className="adm-applications-list">
                {filteredApplications.length === 0 ? (
                  <div className="adm-empty-state">
                    <ClipboardList size={36} className="adm-empty-icon" />
                    <h3>No applications match this filter</h3>
                    <p>Submissions from authenticated applicants via "List Your Hotel" appear here.</p>
                  </div>
                ) : (
                  filteredApplications.map((app) => {
                    const docs = getApplicationDocuments(app);
                    const isBusy = appActionLoadingId === app.id;
                    const badgeKey = app.status === 'rejected' ? 'declined' : app.status;

                    return (
                      <div key={app.id} className={`adm-app-card adm-app-card--${badgeKey}`}>
                        <div className="adm-app-card__header">
                          <div className="adm-app-card__title-group">
                            <span className="adm-app-card__id">
                              {app.referenceNumber} {app.slug ? `· /${app.slug}` : ''}
                            </span>
                            <h3 className="adm-app-card__title">{app.name}</h3>
                            <span className="adm-app-card__area">
                              <MapPin size={13} />
                              {app.area} · {app.address || 'Address pending'}
                            </span>
                          </div>
                          <span className={`adm-badge adm-badge--${badgeKey}`}>
                            {app.status === 'pending'
                              ? 'Pending Review'
                              : app.status === 'approved'
                              ? 'Approved'
                              : 'Declined'}
                          </span>
                        </div>

                        <div className="adm-app-card__grid">
                          <div className="adm-app-info-block">
                            <span className="adm-app-label">Owner / Representative</span>
                            <span className="adm-app-val adm-app-val--strong">{app.ownerName}</span>
                            <div className="adm-app-contacts">
                              <a href={`mailto:${app.contactEmail}`} className="adm-contact-link">
                                <Mail size={12} /> {app.contactEmail}
                              </a>
                              <a href={`tel:${app.contactPhone}`} className="adm-contact-link">
                                <Phone size={12} /> {app.contactPhone}
                              </a>
                            </div>
                          </div>

                          <div className="adm-app-info-block">
                            <span className="adm-app-label">Proposed Category & Capacity</span>
                            <span className="adm-app-val">
                              {app.category} · {app.totalRooms ? `${app.totalRooms} Rooms` : 'Rooms not specified'}
                            </span>
                            <span className="adm-app-sub">
                              {app.startingRate !== null
                                ? `Declared starting rate: ${fmtNGN(app.startingRate)} / night`
                                : 'Starting rate not specified'}
                            </span>
                          </div>

                          <div className="adm-app-info-block adm-app-info-block--full">
                            <span className="adm-app-label">Uploaded Compliance Documents</span>
                            {docs.length === 0 ? (
                              <div className="adm-app-docs-box">
                                <AlertCircle size={14} className="adm-docs-icon" />
                                <span>No compliance documents uploaded</span>
                              </div>
                            ) : (
                              <div className="adm-doc-list">
                                {docs.map((doc) => {
                                  const signKey = `${app.id}:${doc.key}`;
                                  return (
                                    <div key={doc.key} className="adm-doc-row">
                                      <div className="adm-doc-row__info">
                                        <span className="adm-doc-row__label">{doc.label}</span>
                                        <span className="adm-doc-row__path">{doc.path}</span>
                                      </div>
                                      <button
                                        type="button"
                                        className="adm-btn adm-btn--ghost adm-btn--sm"
                                        onClick={() => handleViewDocument(doc.path, signKey)}
                                        disabled={signingDocKey === signKey}
                                      >
                                        <ExternalLink size={13} />
                                        <span>{signingDocKey === signKey ? 'Signing...' : 'View Signed File'}</span>
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          {app.description && (
                            <div className="adm-app-info-block adm-app-info-block--full">
                              <span className="adm-app-label">Property Description</span>
                              <p className="adm-app-desc">{app.description}</p>
                            </div>
                          )}

                          {app.feedback && (
                            <div className="adm-app-info-block adm-app-info-block--full adm-app-feedback-block">
                              <span className="adm-app-label">Admin Assessment Notes:</span>
                              <p>{app.feedback}</p>
                            </div>
                          )}
                        </div>

                        <div className="adm-app-card__footer">
                          <span className="adm-app-timestamp">Submitted {getRelativeTime(app.submittedAt)}</span>

                          <div className="adm-app-card__action-btns">
                            <button
                              className="adm-btn adm-btn--ghost adm-btn--sm"
                              onClick={() => {
                                setApproveFeedback('');
                                setViewAppModal(app);
                              }}
                              title="Review Complete Application"
                            >
                              <Eye size={13} />
                              <span>Review Full Details</span>
                            </button>

                            {app.status === 'pending' ? (
                              <>
                                <button
                                  className="adm-btn adm-btn--outline-danger adm-btn--sm"
                                  onClick={() => openDeclineModal(app)}
                                  disabled={isBusy}
                                >
                                  <X size={14} />
                                  <span>Decline</span>
                                </button>
                                <button
                                  className="adm-btn adm-btn--primary adm-btn--sm"
                                  onClick={() => handleApproveApplication(app)}
                                  disabled={!SAFE_APPROVAL_MIGRATION_004_APPLIED || isBusy}
                                  title={
                                    !SAFE_APPROVAL_MIGRATION_004_APPLIED
                                      ? 'Disabled until migration 20261204000004 is applied to production'
                                      : 'Approve Application'
                                  }
                                >
                                  <Check size={14} />
                                  <span>
                                    {!SAFE_APPROVAL_MIGRATION_004_APPLIED
                                      ? 'Approval Locked'
                                      : isBusy
                                      ? 'Approving...'
                                      : 'Approve'}
                                  </span>
                                </button>
                              </>
                            ) : app.status === 'approved' ? (
                              <div className="adm-approved-info">
                                <CheckCircle2 size={16} className="adm-approved-icon" />
                                <span>
                                  Approved{app.createdHotelId ? ' · Property linked' : ''}
                                </span>
                              </div>
                            ) : (
                              <div className="adm-declined-info">
                                <XCircle size={16} />
                                <span>Declined</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* SECTION: BOOKINGS */}
          {activeSection === 'bookings' && (
            <div className="adm-section-view">
              <div className="adm-section-header">
                <div>
                  <h2 className="adm-section-title">Master Platform Reservations</h2>
                  <p className="adm-section-subtitle">
                    Live bookings and physical room allocations from public.bookings & public.booking_rooms.
                  </p>
                </div>
                <button
                  className="adm-btn adm-btn--ghost adm-btn--sm"
                  onClick={loadBookings}
                  disabled={isLoadingBookings}
                >
                  <RefreshCw size={14} className={isLoadingBookings ? 'adm-spin' : ''} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="adm-filter-bar">
                <div className="adm-search-input-wrap adm-search-input-wrap--wide">
                  <Search size={15} />
                  <input
                    type="text"
                    placeholder="Search by reference, guest name, email, or room..."
                    value={bookingSearch}
                    onChange={(e) => setBookingSearch(e.target.value)}
                  />
                  {bookingSearch && (
                    <button className="adm-clear-search-btn" onClick={() => setBookingSearch('')}>
                      <X size={14} />
                    </button>
                  )}
                </div>

                <div className="adm-filter-dropdowns">
                  <select
                    className="adm-select"
                    value={bookingHotelFilter}
                    onChange={(e) => setBookingHotelFilter(e.target.value)}
                  >
                    <option value="all">All Properties</option>
                    {adminHotels.map((h) => (
                      <option key={h.id} value={h.slug}>
                        {h.name}
                      </option>
                    ))}
                  </select>

                  <select
                    className="adm-select"
                    value={bookingStatusFilter}
                    onChange={(e) => setBookingStatusFilter(e.target.value)}
                  >
                    <option value="all">All Statuses</option>
                    <option value="pending">Pending</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="checked_in">Checked In</option>
                    <option value="checked_out">Checked Out</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              <div className="adm-card adm-card--no-padding">
                <div className="adm-table-wrapper adm-desktop-table">
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>Reference / Guest</th>
                        <th>Hotel & Room(s)</th>
                        <th>Arrival & Departure</th>
                        <th>Status</th>
                        <th>Payment & Total</th>
                        <th className="adm-th--actions">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredReservations.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="adm-table-empty">
                            No reservations match your search or filter criteria.
                          </td>
                        </tr>
                      ) : (
                        filteredReservations.map((res) => (
                          <tr key={res.uuid || res.id}>
                            <td>
                              <div className="adm-cell-primary">{res.guestName}</div>
                              <div className="adm-cell-code">{res.bookingRef}</div>
                            </td>
                            <td>
                              <div className="adm-cell-hotel">{res.hotelName}</div>
                              <div className="adm-cell-room">
                                {res.roomTier} ({res.roomsCount > 1 ? `Rooms ${res.room}` : `Rm ${res.room}`})
                              </div>
                            </td>
                            <td>
                              <div className="adm-cell-date">{fmtDate(res.arrival)}</div>
                              <div className="adm-cell-sub">
                                to {fmtDate(res.departure)} ({res.nights}n)
                              </div>
                            </td>
                            <td>
                              <span className={`adm-badge adm-badge--${res.status}`}>
                                {String(res.status || '').replace(/_/g, ' ')}
                              </span>
                            </td>
                            <td>
                              <div className="adm-cell-price">{fmtNGN(res.total)}</div>
                              <div className="adm-cell-sub">
                                {res.paymentMethod} · {res.paymentStatus}
                              </div>
                            </td>
                            <td className="adm-td--actions">
                              <button
                                className="adm-btn-action adm-btn-action--receipt"
                                onClick={() => handleViewReceipt(res)}
                                title="Open Guest Voucher & Receipt Slip"
                              >
                                <FileText size={14} />
                                <span>Receipt</span>
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards: Reservations */}
                <div className="adm-mobile-cards">
                  {filteredReservations.length === 0 ? (
                    <div className="adm-mobile-cards__empty">
                      No reservations match your search or filter criteria.
                    </div>
                  ) : (
                    filteredReservations.map((res) => (
                      <div key={res.uuid || res.id} className="adm-mobile-card">
                        <div className="adm-mobile-card__top">
                          <div>
                            <div className="adm-cell-primary">{res.guestName}</div>
                            <div className="adm-cell-code">{res.bookingRef}</div>
                          </div>
                          <span className={`adm-badge adm-badge--${res.status}`}>
                            {String(res.status || '').replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="adm-mobile-card__meta">
                          <div>
                            <span className="adm-mobile-card__label">Property & Rooms</span>
                            <div className="adm-cell-hotel">{res.hotelName}</div>
                            <div className="adm-cell-room">
                              {res.roomTier} ({res.roomsCount > 1 ? `Rooms ${res.room}` : `Rm ${res.room}`})
                            </div>
                          </div>
                          <div>
                            <span className="adm-mobile-card__label">Stay Dates</span>
                            <div className="adm-cell-date">{fmtDate(res.arrival)} → {fmtDate(res.departure)}</div>
                            <div className="adm-cell-sub">{res.nights} night(s)</div>
                          </div>
                        </div>
                        <div className="adm-mobile-card__foot">
                          <div>
                            <div className="adm-cell-price">{fmtNGN(res.total)}</div>
                            <div className="adm-cell-sub">{res.paymentMethod} · {res.paymentStatus}</div>
                          </div>
                          <button
                            type="button"
                            className="adm-btn-action adm-btn-action--receipt"
                            onClick={() => handleViewReceipt(res)}
                          >
                            <FileText size={14} />
                            <span>Receipt</span>
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SECTION: USERS & MANAGERS */}
          {activeSection === 'users' && (
            <div className="adm-section-view">
              <div className="adm-section-header">
                <div>
                  <h2 className="adm-section-title">Users & Manager Assignments</h2>
                  <p className="adm-section-subtitle">
                    Manage platform roles and multi-hotel manager assignments via public.profiles & public.hotel_managers.
                  </p>
                </div>
                <div className="adm-section-header__actions">
                  <div className="adm-search-input-wrap">
                    <Search size={15} />
                    <input
                      type="text"
                      placeholder="Search accounts by name or email..."
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                    />
                  </div>
                  <select
                    className="adm-select"
                    value={userRoleFilter}
                    onChange={(e) => setUserRoleFilter(e.target.value)}
                  >
                    <option value="all">All Roles</option>
                    <option value="customer">Customers</option>
                    <option value="hotel_manager">Hotel Managers</option>
                    <option value="admin">Administrators</option>
                  </select>
                  <button
                    className="adm-btn adm-btn--ghost adm-btn--sm"
                    onClick={refreshUsers}
                    disabled={isLoadingUsers}
                  >
                    <RefreshCw size={14} className={isLoadingUsers ? 'adm-spin' : ''} />
                  </button>
                </div>
              </div>

              <div className="adm-card adm-card--no-padding">
                <div className="adm-table-wrapper adm-desktop-table">
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>User Profile</th>
                        <th>Email & Assigned Hotels</th>
                        <th>Role & Access</th>
                        <th>Joined Date</th>
                        <th>Activity</th>
                        <th className="adm-th--actions">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredUsers.length === 0 ? (
                        <tr>
                          <td colSpan={6} style={{ textAlign: 'center', padding: '36px 20px', color: '#64746b' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                              <Users size={28} style={{ opacity: 0.4 }} />
                              <span style={{ fontWeight: 600 }}>No accounts found</span>
                              <span style={{ fontSize: '13px' }}>
                                {userSearch
                                  ? `No accounts matching "${userSearch}"`
                                  : userRoleFilter !== 'all'
                                  ? `No accounts matching filter "${userRoleFilter}"`
                                  : 'No user accounts registered yet.'}
                              </span>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        filteredUsers.map((usr) => {
                          const uRole = normalizeCanonicalRole(usr.role);
                          const uInitials =
                            usr.initials ||
                            (usr.fullName ? usr.fullName.slice(0, 2).toUpperCase() : 'U');
                          const bookingsCount = bookingCountByUser.get(usr.id) || 0;

                          return (
                            <tr key={usr.id}>
                              <td>
                                <div className="adm-user-cell">
                                  <div className="adm-user-avatar">{uInitials}</div>
                                  <div>
                                    <div className="adm-cell-primary">{usr.fullName}</div>
                                    <div className="adm-cell-sub">ID: {usr.id.slice(0, 8)}…</div>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <div className="adm-cell-email">{usr.email || '—'}</div>
                                {usr.assignedHotels?.length > 0 && (
                                  <div className="adm-manager-chips">
                                    {usr.assignedHotels.map((ah) => (
                                      <span
                                        key={ah.hotelId}
                                        className={`adm-manager-chip ${ah.isPrimary ? 'adm-manager-chip--primary' : ''}`}
                                      >
                                        {ah.isPrimary && <Star size={11} />}
                                        <span>{ah.name}</span>
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td>
                                <span className={`adm-role-badge adm-role-badge--${uRole}`}>
                                  {uRole === 'admin'
                                    ? 'Platform Admin'
                                    : uRole === 'hotel_manager'
                                    ? 'Hotel Manager'
                                    : 'Guest / Customer'}
                                </span>
                              </td>
                              <td>
                                <div className="adm-cell-date">{fmtDate(usr.joinedAt)}</div>
                              </td>
                              <td>
                                <span className="adm-cell-sub">{bookingsCount} bookings</span>
                              </td>
                              <td className="adm-td--actions">
                                <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                                  <button
                                    className="adm-btn adm-btn--ghost adm-btn--sm"
                                    onClick={() => openUserRoleModal(usr)}
                                  >
                                    <SlidersHorizontal size={13} />
                                    <span>Role</span>
                                  </button>
                                  <button
                                    className="adm-btn adm-btn--ghost adm-btn--sm"
                                    onClick={() => openManageHotelsModal(usr)}
                                  >
                                    <Building2 size={13} />
                                    <span>Hotels ({usr.assignedHotels?.length || 0})</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards: Users & Managers */}
                <div className="adm-mobile-cards">
                  {filteredUsers.length === 0 ? (
                    <div className="adm-mobile-cards__empty">
                      {userSearch
                        ? `No accounts matching "${userSearch}"`
                        : userRoleFilter !== 'all'
                        ? `No accounts matching filter "${userRoleFilter}"`
                        : 'No user accounts registered yet.'}
                    </div>
                  ) : (
                    filteredUsers.map((usr) => {
                      const uRole = normalizeCanonicalRole(usr.role);
                      const uInitials =
                        usr.initials ||
                        (usr.fullName ? usr.fullName.slice(0, 2).toUpperCase() : 'U');
                      const bookingsCount = bookingCountByUser.get(usr.id) || 0;

                      return (
                        <div key={usr.id} className="adm-mobile-card">
                          <div className="adm-mobile-card__top">
                            <div className="adm-user-cell">
                              <div className="adm-user-avatar">{uInitials}</div>
                              <div style={{ minWidth: 0 }}>
                                <div className="adm-cell-primary">{usr.fullName}</div>
                                <div className="adm-cell-email">{usr.email || '—'}</div>
                              </div>
                            </div>
                            <span className={`adm-role-badge adm-role-badge--${uRole}`}>
                              {uRole === 'admin'
                                ? 'Platform Admin'
                                : uRole === 'hotel_manager'
                                ? 'Hotel Manager'
                                : 'Customer'}
                            </span>
                          </div>

                          {usr.assignedHotels?.length > 0 && (
                            <div className="adm-manager-chips">
                              {usr.assignedHotels.map((ah) => (
                                <span
                                  key={ah.hotelId}
                                  className={`adm-manager-chip ${ah.isPrimary ? 'adm-manager-chip--primary' : ''}`}
                                >
                                  {ah.isPrimary && <Star size={11} />}
                                  <span>{ah.name}</span>
                                </span>
                              ))}
                            </div>
                          )}

                          <div className="adm-mobile-card__foot">
                            <div className="adm-cell-sub">
                              Joined {fmtDate(usr.joinedAt)} · {bookingsCount} bookings
                            </div>
                            <div className="adm-mobile-card__btns">
                              <button
                                type="button"
                                className="adm-btn adm-btn--ghost adm-btn--sm"
                                onClick={() => openUserRoleModal(usr)}
                              >
                                <SlidersHorizontal size={13} />
                                <span>Role</span>
                              </button>
                              <button
                                type="button"
                                className="adm-btn adm-btn--ghost adm-btn--sm"
                                onClick={() => openManageHotelsModal(usr)}
                              >
                                <Building2 size={13} />
                                <span>Hotels ({usr.assignedHotels?.length || 0})</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SECTION: PAYMENTS */}
          {activeSection === 'payments' && (
            <div className="adm-section-view">
              <div className="adm-section-header">
                <div>
                  <h2 className="adm-section-title">Payments & Settlements</h2>
                  <p className="adm-section-subtitle">
                    Genuine records from public.payments and public.settlements. Bank disbursements are recorded only through backend settlement workflows.
                  </p>
                </div>
                <button
                  className="adm-btn adm-btn--ghost adm-btn--sm"
                  onClick={loadFinancials}
                  disabled={isLoadingFinancials}
                >
                  <RefreshCw size={14} className={isLoadingFinancials ? 'adm-spin' : ''} />
                  <span>Refresh Ledger</span>
                </button>
              </div>

              <div className="adm-kpi-grid">
                <div className="adm-kpi-card">
                  <span className="adm-kpi-card__label">Recorded Payments</span>
                  <div className="adm-kpi-card__number">{fmtNGN(paymentSummary.totalPaymentsVolume)}</div>
                  <span className="adm-kpi-card__sub">{financials.payments.length} ledger transaction(s)</span>
                </div>

                <div className="adm-kpi-card adm-kpi-card--highlight">
                  <span className="adm-kpi-card__label">
                    Commission Recorded ({platformSettings.platformCommission}% rule)
                  </span>
                  <div className="adm-kpi-card__number">{fmtNGN(paymentSummary.totalCommissionRecorded)}</div>
                  <span className="adm-kpi-card__sub">Sum of verified payment commissions</span>
                </div>

                <div className="adm-kpi-card">
                  <span className="adm-kpi-card__label">Completed Settlements</span>
                  <div className="adm-kpi-card__number">{fmtNGN(paymentSummary.settledAmount)}</div>
                  <span className="adm-kpi-card__sub">Completed payouts in public.settlements</span>
                </div>

                <div className="adm-kpi-card">
                  <span className="adm-kpi-card__label">Pending Settlements</span>
                  <div className="adm-kpi-card__number">{fmtNGN(paymentSummary.pendingSettlementAmount)}</div>
                  <span className="adm-kpi-card__sub">Queued / processing in public.settlements</span>
                </div>
              </div>

              {/* Payments Ledger */}
              <div className="adm-card adm-card--no-padding" style={{ marginBottom: '24px' }}>
                <div className="adm-card__header adm-card__header--padded">
                  <div>
                    <h3 className="adm-card__title">Platform Transactions Ledger</h3>
                    <p className="adm-card__subtitle">Genuine records in public.payments</p>
                  </div>
                </div>

                <div className="adm-table-wrapper adm-desktop-table">
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>Transaction Ref</th>
                        <th>Booking / Hotel</th>
                        <th>Guest</th>
                        <th>Amount</th>
                        <th>Commission</th>
                        <th>Net Payout</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {financials.payments.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="adm-table-empty">
                            No payment transactions have been recorded in public.payments yet.
                          </td>
                        </tr>
                      ) : (
                        financials.payments.map((pay) => (
                          <tr key={pay.id}>
                            <td>
                              <div className="adm-cell-code">{pay.transactionReference}</div>
                              <div className="adm-cell-sub">
                                {pay.paymentMethod}
                                {pay.verificationChannel ? ` · ${pay.verificationChannel}` : ''}
                              </div>
                            </td>
                            <td>
                              <div className="adm-cell-hotel">{pay.hotelName}</div>
                              <div className="adm-cell-sub">Ref: {pay.bookingRef}</div>
                            </td>
                            <td>
                              <div className="adm-cell-primary">{pay.guestName}</div>
                            </td>
                            <td>
                              <div className="adm-cell-price">{fmtNGN(pay.amount)}</div>
                            </td>
                            <td>
                              <div className="adm-cell-commission">
                                {pay.commissionAmount !== null ? fmtNGN(pay.commissionAmount) : '—'}
                              </div>
                            </td>
                            <td>
                              <div className="adm-cell-net">
                                {pay.netPayoutAmount !== null ? fmtNGN(pay.netPayoutAmount) : '—'}
                              </div>
                            </td>
                            <td>
                              <span className={`adm-badge adm-badge--${pay.paymentStatus}`}>
                                {String(pay.paymentStatus || '').replace(/_/g, ' ')}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards: Payments */}
                <div className="adm-mobile-cards">
                  {financials.payments.length === 0 ? (
                    <div className="adm-mobile-cards__empty">
                      No payment transactions have been recorded in public.payments yet.
                    </div>
                  ) : (
                    financials.payments.map((pay) => (
                      <div key={pay.id} className="adm-mobile-card">
                        <div className="adm-mobile-card__top">
                          <div>
                            <div className="adm-cell-code">{pay.transactionReference}</div>
                            <div className="adm-cell-hotel" style={{ marginTop: '4px' }}>{pay.hotelName}</div>
                            <div className="adm-cell-sub">{pay.guestName} · Ref: {pay.bookingRef}</div>
                          </div>
                          <span className={`adm-badge adm-badge--${pay.paymentStatus}`}>
                            {String(pay.paymentStatus || '').replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="adm-mobile-card__meta">
                          <div>
                            <span className="adm-mobile-card__label">Amount</span>
                            <div className="adm-cell-price">{fmtNGN(pay.amount)}</div>
                            <div className="adm-cell-sub">{pay.paymentMethod}</div>
                          </div>
                          <div>
                            <span className="adm-mobile-card__label">Commission / Net</span>
                            <div className="adm-cell-commission">
                              {pay.commissionAmount !== null ? fmtNGN(pay.commissionAmount) : '—'} fee
                            </div>
                            <div className="adm-cell-net">
                              {pay.netPayoutAmount !== null ? fmtNGN(pay.netPayoutAmount) : '—'} net
                            </div>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Settlements Table */}
              <div className="adm-card adm-card--no-padding">
                <div className="adm-card__header adm-card__header--padded">
                  <div>
                    <h3 className="adm-card__title">Property Settlements</h3>
                    <p className="adm-card__subtitle">Payout records stored in public.settlements</p>
                  </div>
                </div>

                <div className="adm-table-wrapper adm-desktop-table">
                  <table className="adm-table">
                    <thead>
                      <tr>
                        <th>Settlement Ref</th>
                        <th>Hotel</th>
                        <th>Period</th>
                        <th>Gross</th>
                        <th>Commission</th>
                        <th>Net Disbursed</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {financials.settlements.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="adm-table-empty">
                            No property settlements have been generated yet. Automated bank disbursement integration is pending backend setup.
                          </td>
                        </tr>
                      ) : (
                        financials.settlements.map((st) => (
                          <tr key={st.id}>
                            <td>
                              <div className="adm-cell-code">{st.referenceCode}</div>
                              {st.proofReference && <div className="adm-cell-sub">Proof: {st.proofReference}</div>}
                            </td>
                            <td>
                              <div className="adm-cell-hotel">{st.hotelName}</div>
                            </td>
                            <td>
                              <div className="adm-cell-date">
                                {fmtDate(st.periodStart)} – {fmtDate(st.periodEnd)}
                              </div>
                            </td>
                            <td>
                              <div className="adm-cell-price">{fmtNGN(st.grossAmount)}</div>
                            </td>
                            <td>
                              <div className="adm-cell-commission">{fmtNGN(st.commissionDeducted)}</div>
                            </td>
                            <td>
                              <div className="adm-cell-net">{fmtNGN(st.netDisbursed)}</div>
                            </td>
                            <td>
                              <span className={`adm-badge adm-badge--${st.settlementStatus}`}>
                                {st.settlementStatus}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards: Settlements */}
                <div className="adm-mobile-cards">
                  {financials.settlements.length === 0 ? (
                    <div className="adm-mobile-cards__empty">
                      No property settlements have been generated yet. Automated bank disbursement integration is pending backend setup.
                    </div>
                  ) : (
                    financials.settlements.map((st) => (
                      <div key={st.id} className="adm-mobile-card">
                        <div className="adm-mobile-card__top">
                          <div>
                            <div className="adm-cell-code">{st.referenceCode}</div>
                            <div className="adm-cell-hotel" style={{ marginTop: '4px' }}>{st.hotelName}</div>
                            <div className="adm-cell-sub">
                              {fmtDate(st.periodStart)} – {fmtDate(st.periodEnd)}
                            </div>
                          </div>
                          <span className={`adm-badge adm-badge--${st.settlementStatus}`}>
                            {st.settlementStatus}
                          </span>
                        </div>
                        <div className="adm-mobile-card__meta">
                          <div>
                            <span className="adm-mobile-card__label">Gross / Fee</span>
                            <div className="adm-cell-price">{fmtNGN(st.grossAmount)}</div>
                            <div className="adm-cell-commission">{fmtNGN(st.commissionDeducted)} fee</div>
                          </div>
                          <div>
                            <span className="adm-mobile-card__label">Net Disbursed</span>
                            <div className="adm-cell-net">{fmtNGN(st.netDisbursed)}</div>
                            {st.proofReference && <div className="adm-cell-sub">Proof: {st.proofReference}</div>}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SECTION: SETTINGS */}
          {activeSection === 'settings' && (
            <div className="adm-section-view">
              <div className="adm-section-header">
                <div>
                  <h2 className="adm-section-title">Platform Configuration</h2>
                  <p className="adm-section-subtitle">
                    Stored in public.platform_settings (key: platform_commission) and consumed by server-side booking pricing.
                  </p>
                </div>
              </div>

              <div className="adm-settings-container">
                <form className="adm-settings-form" onSubmit={handleSaveSettings}>
                  <div className="adm-card">
                    <h3 className="adm-card__title">Platform Economics</h3>
                    <p className="adm-card__subtitle">
                      {platformSettings.isPersisted
                        ? `Last synced ${fmtDate(platformSettings.updatedAt)}`
                        : 'Using schema defaults (10% commission, 5% levy/VAT) until saved to database.'}
                    </p>

                    <div className="adm-form-grid">
                      <div className="adm-form-group">
                        <label className="adm-label">Platform Commission Take-Rate (%)</label>
                        <input
                          type="number"
                          className="adm-input"
                          min="0"
                          max="30"
                          step="0.1"
                          value={platformSettings.platformCommission}
                          onChange={(e) =>
                            setPlatformSettings({
                              ...platformSettings,
                              platformCommission: Number(e.target.value),
                            })
                          }
                        />
                        <span className="adm-input-hint">Deducted from reservations by booking RPC</span>
                      </div>

                      <div className="adm-form-group">
                        <label className="adm-label">Abraka Tourism Levy / VAT (%)</label>
                        <input
                          type="number"
                          className="adm-input"
                          min="0"
                          max="15"
                          step="0.1"
                          value={platformSettings.tourismLevyVat}
                          onChange={(e) =>
                            setPlatformSettings({
                              ...platformSettings,
                              tourismLevyVat: Number(e.target.value),
                            })
                          }
                        />
                        <span className="adm-input-hint">Applied on room subtotals during checkout</span>
                      </div>
                    </div>
                  </div>

                  <div className="adm-card">
                    <h3 className="adm-card__title">Support & Operations Contacts</h3>
                    <p className="adm-card__subtitle">Optional operations desk metadata stored in platform_settings</p>

                    <div className="adm-form-grid">
                      <div className="adm-form-group">
                        <label className="adm-label">Platform Support Email</label>
                        <input
                          type="email"
                          className="adm-input"
                          placeholder="e.g. support@hotelxperience.ng"
                          value={platformSettings.supportEmail}
                          onChange={(e) =>
                            setPlatformSettings({ ...platformSettings, supportEmail: e.target.value })
                          }
                        />
                      </div>

                      <div className="adm-form-group">
                        <label className="adm-label">Partner Operations Hotline</label>
                        <input
                          type="text"
                          className="adm-input"
                          placeholder="e.g. +234 ..."
                          value={platformSettings.supportPhone}
                          onChange={(e) =>
                            setPlatformSettings({ ...platformSettings, supportPhone: e.target.value })
                          }
                        />
                      </div>
                    </div>
                  </div>

                  <div className="adm-form-actions">
                    <button type="submit" className="adm-btn adm-btn--primary" disabled={isSavingSettings}>
                      <Check size={16} />
                      <span>{isSavingSettings ? 'Saving...' : 'Save Platform Settings'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Decline Modal */}
      {declineModalApp && (
        <div className="adm-modal-overlay">
          <div className="adm-modal">
            <div className="adm-modal__head">
              <h3>Decline Application: {declineModalApp.name}</h3>
              <button className="adm-modal__close" onClick={() => setDeclineModalApp(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="adm-modal__body">
              <p>
                Provide feedback explaining what documents or requirements must be resolved before re-applying.
              </p>
              <textarea
                className="adm-textarea"
                rows={4}
                placeholder="e.g. Please provide valid fire safety clearance..."
                value={declineReason}
                onChange={(e) => setDeclineReason(e.target.value)}
              />
            </div>
            <div className="adm-modal__foot">
              <button
                className="adm-btn adm-btn--ghost"
                onClick={() => setDeclineModalApp(null)}
                disabled={appActionLoadingId === declineModalApp.id}
              >
                Cancel
              </button>
              <button
                className="adm-btn adm-btn--danger"
                onClick={handleConfirmDecline}
                disabled={appActionLoadingId === declineModalApp.id}
              >
                {appActionLoadingId === declineModalApp.id ? 'Declining...' : 'Decline Application'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* User Role Modal */}
      {userRoleModal && (
        <div className="adm-modal-overlay">
          <div className="adm-modal">
            <div className="adm-modal__head">
              <h3>Change Role: {userRoleModal.fullName || userRoleModal.email}</h3>
              <button className="adm-modal__close" onClick={() => setUserRoleModal(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="adm-modal__body">
              <p className="adm-modal-desc">
                Updates canonical role in public.profiles (customer, hotel_manager, or admin).
              </p>
              <div className="adm-role-options">
                <label className="adm-radio-label">
                  <input
                    type="radio"
                    name="roleOption"
                    value="customer"
                    checked={selectedNewRole === 'customer'}
                    onChange={() => setSelectedNewRole('customer')}
                    disabled={isUpdatingRole}
                  />
                  <div>
                    <strong>Guest / Customer</strong>
                    <p>Can browse properties, save favorites, submit applications, and book stays.</p>
                  </div>
                </label>

                <label className="adm-radio-label">
                  <input
                    type="radio"
                    name="roleOption"
                    value="hotel_manager"
                    checked={selectedNewRole === 'hotel_manager'}
                    onChange={() => setSelectedNewRole('hotel_manager')}
                    disabled={isUpdatingRole}
                  />
                  <div>
                    <strong>Hotel Manager (hotel_manager)</strong>
                    <p>Can manage assigned hotel rooms, categories, and guest check-ins.</p>
                  </div>
                </label>

                <label className="adm-radio-label">
                  <input
                    type="radio"
                    name="roleOption"
                    value="admin"
                    checked={selectedNewRole === 'admin'}
                    onChange={() => setSelectedNewRole('admin')}
                    disabled={isUpdatingRole}
                  />
                  <div>
                    <strong>Platform Administrator</strong>
                    <p>Full governance over applications, hotels, users, financial ledgers, and settings.</p>
                  </div>
                </label>
              </div>
            </div>
            <div className="adm-modal__foot">
              <button
                className="adm-btn adm-btn--ghost"
                onClick={() => setUserRoleModal(null)}
                disabled={isUpdatingRole}
              >
                Cancel
              </button>
              <button
                className="adm-btn adm-btn--primary"
                onClick={handleSaveUserRole}
                disabled={isUpdatingRole}
              >
                {isUpdatingRole ? 'Saving Role…' : 'Save Role'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Hotel Manager Assignment Modal */}
      {manageHotelsUser && (
        <div className="adm-modal-overlay">
          <div className="adm-modal adm-modal--lg">
            <div className="adm-modal__head">
              <div>
                <span className="adm-cell-code" style={{ display: 'block', marginBottom: '4px' }}>
                  {manageHotelsUser.email}
                </span>
                <h3>Manage Hotel Assignments: {manageHotelsUser.fullName}</h3>
              </div>
              <button className="adm-modal__close" onClick={() => setManageHotelsUserId(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="adm-modal__body" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
              <p className="adm-modal-desc">
                Assign multiple properties via public.hotel_managers. Only one property per user can be marked primary at a time.
              </p>

              <div className="adm-inv-section">
                <span className="adm-app-label">Current Property Assignments</span>
                {(manageHotelsUser.assignedHotels || []).length === 0 ? (
                  <p style={{ marginTop: '8px', marginBottom: 0 }}>No hotels assigned to this user yet.</p>
                ) : (
                  <div className="adm-doc-list">
                    {manageHotelsUser.assignedHotels.map((ah) => (
                      <div key={ah.hotelId} className="adm-doc-row">
                        <div className="adm-doc-row__info">
                          <span className="adm-doc-row__label">
                            {ah.name} {ah.isPrimary ? '· Primary Property' : ''}
                          </span>
                          <span className="adm-doc-row__path">
                            /{ah.slug} · {ah.isPublished ? 'Published' : 'Draft'}
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          {!ah.isPrimary && (
                            <button
                              type="button"
                              className="adm-btn adm-btn--ghost adm-btn--sm"
                              onClick={() => handleSetPrimaryHotel(manageHotelsUser.id, ah.hotelId)}
                              disabled={isMutatingManagerHotel}
                            >
                              <Star size={13} /> Make Primary
                            </button>
                          )}
                          <button
                            type="button"
                            className="adm-btn adm-btn--outline-danger adm-btn--sm"
                            onClick={() => handleRemoveAssignedHotel(manageHotelsUser.id, ah.hotelId)}
                            disabled={isMutatingManagerHotel}
                          >
                            <X size={13} /> Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <form onSubmit={handleAssignHotelToUser} className="adm-inv-section" style={{ marginBottom: 0 }}>
                <span className="adm-app-label">Assign Additional Property</span>
                <div className="adm-form-grid">
                  <div className="adm-form-group">
                    <label className="adm-label">Property</label>
                    <select
                      className="adm-select"
                      value={assignHotelId}
                      onChange={(e) => setAssignHotelId(e.target.value)}
                      required
                    >
                      <option value="">Select hotel...</option>
                      {adminHotels
                        .filter((h) => !h.isDeleted)
                        .map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name} ({h.isPublished ? 'Live' : 'Draft'})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="adm-form-group" style={{ justifyContent: 'center' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', marginTop: '20px' }}>
                      <input
                        type="checkbox"
                        checked={assignAsPrimary}
                        onChange={(e) => setAssignAsPrimary(e.target.checked)}
                      />
                      <span>Set as Primary Property</span>
                    </label>
                  </div>
                </div>
                <div style={{ marginTop: '14px', display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="submit"
                    className="adm-btn adm-btn--primary adm-btn--sm"
                    disabled={isMutatingManagerHotel}
                  >
                    <Plus size={14} /> Assign Property
                  </button>
                </div>
              </form>
            </div>
            <div className="adm-modal__foot">
              <button className="adm-btn adm-btn--ghost" onClick={() => setManageHotelsUserId(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hotel Room Categories & Physical Rooms Modal */}
      {inventoryHotel && (
        <div className="adm-modal-overlay">
          <div className="adm-modal adm-modal--xl">
            <div className="adm-modal__head">
              <div>
                <span className="adm-cell-code" style={{ display: 'block', marginBottom: '4px' }}>
                  /{inventoryHotel.slug}
                </span>
                <h3>Room Inventory: {inventoryHotel.name}</h3>
              </div>
              <button className="adm-modal__close" onClick={() => setInventoryHotelId(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="adm-modal__body" style={{ maxHeight: '76vh', overflowY: 'auto' }}>
              {inventoryHotel.totalCategoriesCount === 0 && (
                <div className="adm-error-banner" style={{ background: '#fffbeb', borderColor: '#fde68a', color: '#92400e' }}>
                  <span>
                    No room categories exist yet. Approval does not auto-generate rooms; add at least one real room category and sync physical rooms before publishing for guest booking.
                  </span>
                </div>
              )}

              {/* Existing Categories & Sync */}
              <div style={{ marginBottom: '20px' }}>
                <span className="adm-app-label">Room Categories & Physical Room Reconciliation</span>
                {inventoryHotel.roomCategories.length === 0 ? (
                  <p style={{ marginTop: '8px' }}>No categories configured for this property yet.</p>
                ) : (
                  inventoryHotel.roomCategories.map((cat) => {
                    const catRooms = inventoryHotel.physicalRooms.filter((r) => r.categoryId === cat.id);
                    const cfg = syncInputs[cat.id] || { desiredCount: catRooms.length, prefix: 'RM-' };

                    return (
                      <div key={cat.id} className="adm-inv-section" style={{ marginTop: '10px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                          <div>
                            <strong>{cat.name}</strong>
                            <div style={{ fontSize: '12.5px', color: 'var(--adm-text-muted)', marginTop: '2px' }}>
                              {cat.baseRateNightly !== null ? `${fmtNGN(cat.baseRateNightly)} / night` : 'Rate unset'} ·{' '}
                              {cat.capacity || `Max ${cat.maxGuests || 2} guests`} · {catRooms.length} physical room(s)
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <input
                              type="text"
                              className="adm-input"
                              style={{ width: '90px', padding: '6px 10px' }}
                              placeholder="Prefix"
                              value={cfg.prefix}
                              onChange={(e) =>
                                setSyncInputs((prev) => ({
                                  ...prev,
                                  [cat.id]: { ...cfg, prefix: e.target.value },
                                }))
                              }
                            />
                            <input
                              type="number"
                              className="adm-input"
                              style={{ width: '80px', padding: '6px 10px' }}
                              min="0"
                              max="200"
                              value={cfg.desiredCount}
                              onChange={(e) =>
                                setSyncInputs((prev) => ({
                                  ...prev,
                                  [cat.id]: { ...cfg, desiredCount: Number(e.target.value) },
                                }))
                              }
                            />
                            <button
                              type="button"
                              className="adm-btn adm-btn--primary adm-btn--sm"
                              onClick={() => handleSyncCategoryRooms(cat)}
                              disabled={syncingCategoryId === cat.id}
                            >
                              <RefreshCw size={13} className={syncingCategoryId === cat.id ? 'adm-spin' : ''} />
                              <span>{syncingCategoryId === cat.id ? 'Syncing...' : 'Sync Rooms'}</span>
                            </button>
                          </div>
                        </div>

                        {catRooms.length > 0 && (
                          <div className="adm-room-chips">
                            {catRooms.map((room) => (
                              <div key={room.id} className="adm-room-chip">
                                <strong>Rm {room.roomNumber}</strong>
                                <select
                                  className="adm-select"
                                  style={{ padding: '2px 6px', fontSize: '11.5px' }}
                                  value={room.operationalStatus}
                                  disabled={updatingRoomId === room.id}
                                  onChange={(e) => handleUpdateRoomStatus(room.id, e.target.value)}
                                >
                                  <option value="available">Available</option>
                                  <option value="reserved">Reserved</option>
                                  <option value="occupied">Occupied</option>
                                  <option value="maintenance">Maintenance</option>
                                  <option value="out_of_order">Out of Order</option>
                                </select>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Add Genuine Room Category Form */}
              <form onSubmit={handleCreateCategory} className="adm-inv-section" style={{ marginBottom: 0 }}>
                <span className="adm-app-label">Add Room Category</span>
                <div className="adm-form-grid">
                  <div className="adm-form-group">
                    <label className="adm-label">Category Name *</label>
                    <input
                      type="text"
                      className="adm-input"
                      placeholder="e.g. Executive King Suite"
                      value={newCategoryForm.name}
                      onChange={(e) => setNewCategoryForm({ ...newCategoryForm, name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="adm-form-group">
                    <label className="adm-label">Nightly Rate (NGN) *</label>
                    <input
                      type="number"
                      className="adm-input"
                      min="1"
                      placeholder="e.g. 45000"
                      value={newCategoryForm.baseRateNightly}
                      onChange={(e) =>
                        setNewCategoryForm({ ...newCategoryForm, baseRateNightly: e.target.value })
                      }
                      required
                    />
                  </div>
                  <div className="adm-form-group">
                    <label className="adm-label">Max Guests</label>
                    <input
                      type="number"
                      className="adm-input"
                      min="1"
                      max="16"
                      value={newCategoryForm.maxGuests}
                      onChange={(e) =>
                        setNewCategoryForm({ ...newCategoryForm, maxGuests: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="adm-form-group">
                    <label className="adm-label">Bed Configuration</label>
                    <input
                      type="text"
                      className="adm-input"
                      placeholder="e.g. 1 King Bed"
                      value={newCategoryForm.bedConfiguration}
                      onChange={(e) =>
                        setNewCategoryForm({ ...newCategoryForm, bedConfiguration: e.target.value })
                      }
                    />
                  </div>
                </div>
                <div style={{ marginTop: '14px', display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="submit"
                    className="adm-btn adm-btn--primary adm-btn--sm"
                    disabled={isSavingCategory}
                  >
                    <Plus size={14} />
                    <span>{isSavingCategory ? 'Saving...' : 'Create Category'}</span>
                  </button>
                </div>
              </form>
            </div>
            <div className="adm-modal__foot">
              <button className="adm-btn adm-btn--ghost" onClick={() => setInventoryHotelId(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Application Review Modal (responsive .adm-form-grid) */}
      {viewAppModal && (
        <div className="adm-modal-overlay">
          <div className="adm-modal adm-modal--lg">
            <div className="adm-modal__head">
              <div>
                <span className="adm-cell-code" style={{ display: 'block', marginBottom: '4px' }}>
                  {viewAppModal.referenceNumber} {viewAppModal.slug ? `· /${viewAppModal.slug}` : ''}
                </span>
                <h3 style={{ margin: 0 }}>{viewAppModal.name}</h3>
              </div>
              <button className="adm-modal__close" onClick={() => setViewAppModal(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="adm-modal__body" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
              <div className="adm-form-grid" style={{ marginTop: 0, marginBottom: '20px' }}>
                <div>
                  <span className="adm-app-label">Status</span>
                  <div>
                    <span
                      className={`adm-badge adm-badge--${
                        viewAppModal.status === 'rejected' ? 'declined' : viewAppModal.status
                      }`}
                    >
                      {viewAppModal.status === 'pending'
                        ? 'Pending Review'
                        : viewAppModal.status === 'approved'
                        ? 'Approved'
                        : 'Declined'}
                    </span>
                  </div>
                </div>
                <div>
                  <span className="adm-app-label">Category</span>
                  <div className="adm-app-val adm-app-val--strong">{viewAppModal.category || 'Hotel'}</div>
                </div>
                <div>
                  <span className="adm-app-label">Applicant Full Name</span>
                  <div className="adm-app-val adm-app-val--strong">{viewAppModal.ownerName}</div>
                </div>
                <div>
                  <span className="adm-app-label">Applicant Role</span>
                  <div className="adm-app-val">{viewAppModal.applicantRole || 'Not specified'}</div>
                </div>
                <div>
                  <span className="adm-app-label">Contact Email</span>
                  <a href={`mailto:${viewAppModal.contactEmail}`} className="adm-contact-link">
                    <Mail size={12} /> {viewAppModal.contactEmail}
                  </a>
                </div>
                <div>
                  <span className="adm-app-label">Contact Phone</span>
                  <a href={`tel:${viewAppModal.contactPhone}`} className="adm-contact-link">
                    <Phone size={12} /> {viewAppModal.contactPhone}
                  </a>
                </div>
                <div>
                  <span className="adm-app-label">District / Neighbourhood</span>
                  <div className="adm-app-val">{viewAppModal.area}</div>
                </div>
                <div>
                  <span className="adm-app-label">Declared Starting Rate</span>
                  <div className="adm-app-val adm-app-val--strong">
                    {viewAppModal.startingRate !== null
                      ? `${fmtNGN(viewAppModal.startingRate)} / night`
                      : 'Not specified'}
                  </div>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <span className="adm-app-label">Street Address</span>
                  <div className="adm-app-val">{viewAppModal.address || 'Not specified'}</div>
                </div>
                {viewAppModal.nearbyLandmark && (
                  <div>
                    <span className="adm-app-label">Nearby Landmark</span>
                    <div className="adm-app-val">{viewAppModal.nearbyLandmark}</div>
                  </div>
                )}
                {viewAppModal.businessRegStatus && (
                  <div>
                    <span className="adm-app-label">Business Registration</span>
                    <div className="adm-app-val">
                      {viewAppModal.businessRegStatus}{' '}
                      {viewAppModal.businessRegNumber ? `(${viewAppModal.businessRegNumber})` : ''}
                    </div>
                  </div>
                )}
                <div>
                  <span className="adm-app-label">Declared Units</span>
                  <div className="adm-app-val">
                    {viewAppModal.totalRooms ? `${viewAppModal.totalRooms} Rooms` : 'Not specified'}
                  </div>
                </div>
              </div>

              {viewAppModal.roomTypesOverview && (
                <div style={{ marginBottom: '16px' }}>
                  <span className="adm-app-label">Room Categories Overview</span>
                  <p className="adm-app-desc" style={{ marginTop: '4px' }}>
                    {viewAppModal.roomTypesOverview}
                  </p>
                </div>
              )}

              {viewAppModal.description && (
                <div style={{ marginBottom: '16px' }}>
                  <span className="adm-app-label">Property Description & Highlights</span>
                  <p className="adm-app-desc" style={{ marginTop: '4px' }}>
                    {viewAppModal.description}
                  </p>
                </div>
              )}

              {viewAppModal.facilities && viewAppModal.facilities.length > 0 && (
                <div style={{ marginBottom: '16px' }}>
                  <span className="adm-app-label">Reported Facilities & Amenities</span>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '6px' }}>
                    {viewAppModal.facilities.map((fac) => (
                      <span
                        key={fac}
                        style={{
                          background: '#eef6f1',
                          color: '#174b2f',
                          padding: '4px 10px',
                          borderRadius: '6px',
                          fontSize: '12px',
                        }}
                      >
                        ✓ {fac}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ marginBottom: '16px' }}>
                <span className="adm-app-label">Private Verification Documents (hotel-documents)</span>
                {getApplicationDocuments(viewAppModal).length === 0 ? (
                  <div className="adm-app-docs-box" style={{ marginTop: '6px' }}>
                    <AlertCircle size={16} className="adm-docs-icon" />
                    <span>No compliance documents uploaded for this application.</span>
                  </div>
                ) : (
                  <div className="adm-doc-list">
                    {getApplicationDocuments(viewAppModal).map((doc) => {
                      const signKey = `modal:${viewAppModal.id}:${doc.key}`;
                      return (
                        <div key={doc.key} className="adm-doc-row">
                          <div className="adm-doc-row__info">
                            <span className="adm-doc-row__label">{doc.label}</span>
                            <span className="adm-doc-row__path">{doc.path}</span>
                          </div>
                          <button
                            type="button"
                            className="adm-btn adm-btn--ghost adm-btn--sm"
                            onClick={() => handleViewDocument(doc.path, signKey)}
                            disabled={signingDocKey === signKey}
                          >
                            <ExternalLink size={13} />
                            <span>{signingDocKey === signKey ? 'Signing...' : 'Open Signed Document'}</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {!SAFE_APPROVAL_MIGRATION_004_APPLIED && viewAppModal.status === 'pending' && (
                <div
                  className="adm-error-banner"
                  role="status"
                  style={{ background: '#fffbeb', borderColor: '#fde68a', color: '#92400e', marginBottom: '12px' }}
                >
                  <span>
                    Approval is locked until migration <code>20261204000004_harden_admin_approval_and_audit_security.sql</code> is applied to production.
                  </span>
                </div>
              )}

              {viewAppModal.status === 'pending' && (
                <div style={{ marginBottom: '12px' }}>
                  <span className="adm-app-label">Approval Feedback Notes (Optional)</span>
                  <textarea
                    className="adm-textarea"
                    rows={2}
                    placeholder="Optional assessment feedback stored on approval..."
                    value={approveFeedback}
                    onChange={(e) => setApproveFeedback(e.target.value)}
                    disabled={!SAFE_APPROVAL_MIGRATION_004_APPLIED}
                    style={{ marginTop: '6px' }}
                  />
                </div>
              )}

              {viewAppModal.feedback && (
                <div className="adm-app-feedback-block" style={{ marginBottom: '16px' }}>
                  <span className="adm-app-label">Administrative Review Notes:</span>
                  <p style={{ marginTop: '4px' }}>{viewAppModal.feedback}</p>
                </div>
              )}
            </div>
            <div className="adm-modal__foot">
              <button className="adm-btn adm-btn--ghost" onClick={() => setViewAppModal(null)}>
                Close
              </button>
              {viewAppModal.status === 'pending' && (
                <>
                  <button
                    className="adm-btn adm-btn--danger"
                    onClick={() => openDeclineModal(viewAppModal)}
                    disabled={appActionLoadingId === viewAppModal.id}
                  >
                    <X size={15} /> Decline Application
                  </button>
                  <button
                    className="adm-btn adm-btn--primary"
                    onClick={() => handleApproveApplication(viewAppModal, approveFeedback)}
                    disabled={!SAFE_APPROVAL_MIGRATION_004_APPLIED || appActionLoadingId === viewAppModal.id}
                    title={
                      !SAFE_APPROVAL_MIGRATION_004_APPLIED
                        ? 'Disabled until migration 20261204000004 is applied to production'
                        : 'Approve Application'
                    }
                  >
                    <Check size={15} />{' '}
                    {!SAFE_APPROVAL_MIGRATION_004_APPLIED
                      ? 'Approval Locked'
                      : appActionLoadingId === viewAppModal.id
                      ? 'Approving...'
                      : 'Approve Application'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
