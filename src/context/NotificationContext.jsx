import { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { useAuth } from './AuthContext';

const NotificationContext = createContext(null);

const STORAGE_KEY_NOTIFS = 'lodgekeys_notifications_v1';
const STORAGE_KEY_BOOKINGS = 'lodgekeys_bookings_v1';

function formatNotifTimestamp(isoStr) {
  if (!isoStr) return '';
  try {
    const dt = new Date(isoStr);
    return dt.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoStr;
  }
}

function formatRoomLabel(rawRoomNumber) {
  if (!rawRoomNumber) return '';
  const val = String(rawRoomNumber).trim();
  if (/^rooms?\s/i.test(val)) return val;
  return val.includes(',') ? `Rooms ${val}` : `Room ${val}`;
}

function mapDbNotification(row) {
  const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  const bookingData = meta.booking_ref || meta.booking_id
    ? {
        id: meta.booking_ref || row.booking_reference,
        bookingRef: meta.booking_ref || row.booking_reference,
        hotelName: meta.hotel_name || 'HOTEL XPERIENCE',
        roomNumber: formatRoomLabel(meta.room_number),
        dates: {
          arrival: meta.check_in || '',
          departure: meta.check_out || '',
          nights: meta.nights || 1,
          guests: meta.guests || '',
        },
        guest: meta.guest || {},
        totalAmount: Number(meta.total_amount || 0),
        paymentMethod: meta.payment_method || 'hotel',
      }
    : null;

  return {
    id: row.id,
    title: row.title,
    message: row.message,
    timestamp: formatNotifTimestamp(row.created_at),
    createdAt: row.created_at,
    read: Boolean(row.is_read),
    bookingRef: row.booking_reference || meta.booking_ref || null,
    bookingData,
  };
}

export function NotificationProvider({ children }) {
  const { currentUser, isAuthenticated } = useAuth();
  const [notifications, setNotifications] = useState([]);
  const [bookings, setBookings] = useState(() => {
    if (isSupabaseConfigured) return [];
    try {
      const stored = localStorage.getItem(STORAGE_KEY_BOOKINGS);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });
  const [activeReceipt, setActiveReceipt] = useState(null);

  const addBookingToUserRef = useRef(null);
  const registerUserBookingHandler = (handler) => {
    addBookingToUserRef.current = handler;
  };

  const refreshNotifications = useCallback(async () => {
    if (!isSupabaseConfigured) {
      try {
        const stored = localStorage.getItem(STORAGE_KEY_NOTIFS);
        setNotifications(stored ? JSON.parse(stored) : []);
      } catch {
        setNotifications([]);
      }
      return;
    }

    if (!isAuthenticated || !currentUser?.id) {
      setNotifications([]);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('notifications')
        .select('id, title, message, booking_reference, metadata, is_read, read_at, created_at')
        .eq('user_id', currentUser.id)
        .order('created_at', { ascending: false })
        .limit(50);

      if (!error && Array.isArray(data)) {
        setNotifications(data.map(mapDbNotification));
      }
    } catch (err) {
      console.warn('Failed to fetch notifications from Supabase:', err);
    }
  }, [isAuthenticated, currentUser?.id]);

  // Load real notifications from Supabase when authenticated
  useEffect(() => {
    refreshNotifications();
  }, [refreshNotifications]);

  // Subscribe to realtime notifications for the authenticated user
  useEffect(() => {
    if (!isSupabaseConfigured || !isAuthenticated || !currentUser?.id) return;

    const channel = supabase
      .channel(`user-notifications-${currentUser.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${currentUser.id}`,
        },
        () => {
          refreshNotifications();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [isAuthenticated, currentUser?.id, refreshNotifications]);

  // Persist offline demo storage only when Supabase is not configured
  useEffect(() => {
    if (isSupabaseConfigured) return;
    try {
      localStorage.setItem(STORAGE_KEY_NOTIFS, JSON.stringify(notifications));
    } catch (e) {
      console.error('Error saving notifications', e);
    }
  }, [notifications]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    try {
      localStorage.setItem(STORAGE_KEY_BOOKINGS, JSON.stringify(bookings));
    } catch (e) {
      console.error('Error saving bookings', e);
    }
  }, [bookings]);

  const addBookingNotification = async (booking) => {
    const newBooking = {
      id: booking.bookingRef || `LK-${Math.random().toString(36).substr(2, 8).toUpperCase()}`,
      timestamp: new Date().toISOString(),
      ...booking,
    };

    setBookings((prev) => [newBooking, ...prev]);

    if (addBookingToUserRef.current) {
      try { addBookingToUserRef.current(newBooking); } catch { /* noop */ }
    }

    if (isSupabaseConfigured) {
      // create_booking_atomic already persists the notification row for authenticated users.
      if (currentUser?.id) {
        await refreshNotifications();
      }
      return;
    }

    const newNotification = {
      id: `notif-${Date.now()}`,
      title: `Booking Confirmed: ${booking.roomNumber} at ${booking.hotelName}`,
      message: `Your reservation (${newBooking.id}) for ${booking.dates?.nights || 1} nights has been confirmed by the front desk.`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      read: false,
      bookingRef: newBooking.id,
      bookingData: newBooking,
    };
    setNotifications((prev) => [newNotification, ...prev]);
  };

  const markAllAsRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));

    if (isSupabaseConfigured && currentUser?.id) {
      try {
        await supabase
          .from('notifications')
          .update({ is_read: true, read_at: new Date().toISOString() })
          .eq('user_id', currentUser.id)
          .eq('is_read', false);
      } catch (err) {
        console.warn('Failed to mark notifications as read:', err);
      }
    }
  };

  const clearNotification = async (id) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));

    if (isSupabaseConfigured && currentUser?.id && id) {
      try {
        await supabase
          .from('notifications')
          .delete()
          .eq('id', id)
          .eq('user_id', currentUser.id);
      } catch (err) {
        console.warn('Failed to clear notification:', err);
      }
    }
  };

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        bookings,
        unreadCount,
        refreshNotifications,
        addBookingNotification,
        markAllAsRead,
        clearNotification,
        activeReceipt,
        setActiveReceipt,
        registerUserBookingHandler,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications must be used within a NotificationProvider');
  }
  return context;
}
