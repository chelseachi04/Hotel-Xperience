import { STORAGE_KEYS } from './storageKeys.js';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient.js';

export function generateBookingReference() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'LK-';
  for (let i = 0; i < 8; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

export function calculateStayPricing(nightlyRate, nights, roomsCount = 1, addOns = [], taxRatePct = 0) {
  const safeNights = Math.max(1, Number(nights) || 1);
  const safeRooms = Math.max(1, Number(roomsCount) || 1);
  const safeRate = Number(nightlyRate) || 0;

  const roomSubtotal = safeRate * safeNights * safeRooms;
  const addOnsTotal = (addOns || []).reduce((sum, a) => sum + (Number(a.priceNumeric || a.price) || 0), 0);
  const taxableAmount = roomSubtotal + addOnsTotal;
  const taxAmount = taxRatePct > 0 ? Math.round((taxableAmount * taxRatePct) / 100) : 0;
  const grandTotal = taxableAmount + taxAmount;

  return {
    nightlyRate: safeRate,
    nights: safeNights,
    roomsCount: safeRooms,
    roomSubtotal,
    addOnsTotal,
    taxRatePct,
    taxAmount,
    grandTotal,
  };
}

/**
 * Returns the current date (YYYY-MM-DD) in the hotel's local timezone (Abraka / Nigeria: UTC+1).
 */
export function getHotelLocalDate(timeZone = 'Africa/Lagos') {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(new Date());
  } catch {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
}

/**
 * Maps a database row from public.bookings into a client booking object.
 */
export function mapDatabaseBooking(row) {
  if (!row) return null;
  const roomNumber = row.rooms?.room_number ? `Room ${row.rooms.room_number}` : (row.room_number || row.room || 'Room Unassigned');
  const roomName = row.room_categories?.name || row.roomTier || row.roomName || 'Standard Room';

    const arr = row.check_in_date || row.dates?.arrival || '';
    const dep = row.check_out_date || row.dates?.departure || '';
    let computedNights = Number(row.nights_count || row.dates?.nights || 0);
    if (!computedNights && arr && dep) {
      const diff = (new Date(dep) - new Date(arr)) / (1000 * 60 * 60 * 24);
      computedNights = Math.max(1, Math.round(diff));
    }
    const nights = computedNights || 1;
    const total = Number(row.total_amount ?? row.grand_total ?? row.total ?? 0);

    const paymentMethod = row.payment_method || 'hotel';
    let payment = 'Pay at Hotel';
    if (row.payment_status === 'paid' || paymentMethod === 'card' || paymentMethod === 'paystack') {
      payment = 'Paid Online';
    } else if (paymentMethod === 'bank_transfer') {
      payment = 'Bank Transfer';
    }

    return {
      id: row.booking_reference || row.id,
      uuid: row.id,
      bookingRef: row.booking_reference || row.id,
      customerId: row.customer_id,
      hotelId: row.hotel_id,
      hotelName: row.hotels?.name || row.hotelName || 'HOTEL XPERIENCE Partner Property',
      hotelSlug: row.hotels?.slug || row.hotelSlug || '',
      hotelAddress: row.hotels?.address || row.hotels?.location || '',
      hotelImage: row.hotels?.featured_image || row.hotels?.image_url || '/images/hotel-1.jpg',
      roomName,
      roomNumber,
      room: row.rooms?.room_number || row.room || '—',
      roomTier: roomName,
      allocatedRoomNumber: row.rooms?.room_number || row.allocatedRoomNumber || null,
      roomId: row.room_id,
      roomCategoryId: row.room_category_id,
      guest: {
        fullName: row.guest_full_name || row.guest?.fullName || 'Guest',
        email: row.guest_email || row.guest?.email || '',
        phone: row.guest_phone || row.guest?.phone || '',
        specialRequests: row.guest_special_requests || row.special_requests || '',
      },
      guestName: row.guest_full_name || row.guest?.fullName || 'Guest',
      guestEmail: row.guest_email || row.guest?.email || '',
      guestPhone: row.guest_phone || row.guest?.phone || '',
      dates: {
        arrival: arr,
        departure: dep,
        nights,
        guests: Number(row.guests_count || row.dates?.guests || 1),
        roomsCount: Number(row.rooms_count || row.dates?.roomsCount || 1),
      },
      arrival: arr,
      departure: dep,
      nights,
      roomPriceNumeric: Number(row.nightly_rate || (nights > 0 ? Math.round(total / nights) : 0)),
      roomSubtotal: Number(row.room_subtotal || total),
      addOnsTotal: Number(row.add_ons_total || 0),
      taxAmount: Number(row.tax_amount || 0),
      taxRatePct: Number(row.tax_rate_pct || 0),
      totalAmount: total,
      total,
      paymentMethod,
      payment,
      status: row.booking_status || row.status || 'confirmed',
      bookingStatus: row.booking_status || row.status || 'confirmed',
      checkedInAt: row.checked_in_at || null,
      checkedOutAt: row.checked_out_at || null,
      cancelledAt: row.cancelled_at || null,
      createdAt: row.created_at || new Date().toISOString(),
      timestamp: row.created_at || new Date().toISOString(),
    };
  }

export const bookingService = {
  generateReference: generateBookingReference,
  calculatePricing: calculateStayPricing,
  getHotelLocalDate,
  mapDatabaseBooking,

  /**
   * Fetches real bookings belonging ONLY to the authenticated customer from Supabase.
   */
  async fetchCustomerBookings(userId) {
    if (!userId) {
      return { data: [], error: null };
    }

    if (!isSupabaseConfigured) {
      // Local demo mode: strictly read customer-specific bookings
      try {
        const raw = localStorage.getItem(`lodgekeys_customer_bookings_${userId}`);
        const list = raw ? JSON.parse(raw) : [];
        return { data: list, error: null };
      } catch {
        return { data: [], error: null };
      }
    }

    try {
      const { data, error } = await supabase
        .from('bookings')
        .select(`
          id,
          booking_reference,
          customer_id,
          hotel_id,
          room_id,
          room_category_id,
          check_in_date,
          check_out_date,
          nights_count,
          rooms_count,
          guests_count,
          guests_display,
          guest_full_name,
          guest_email,
          guest_phone,
          guest_special_requests,
          nightly_rate,
          room_subtotal,
          add_ons_total,
          tax_rate_pct,
          tax_amount,
          grand_total,
          payment_method,
          booking_status,
          checked_in_at,
          checked_out_at,
          cancelled_at,
          created_at,
          hotels:hotel_id (
            id,
            slug,
            name,
            location,
            address,
            image_url,
            starting_rate
          ),
          rooms:room_id (
            id,
            room_number,
            floor
          ),
          room_categories:room_category_id (
            id,
            name,
            slug
          )
        `)
        .eq('customer_id', userId)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Error fetching customer bookings from Supabase:', error);
        return { data: null, error: error.message || 'Failed to load bookings' };
      }

      const mapped = (data || []).map(mapDatabaseBooking);
      return { data: mapped, error: null };
    } catch (err) {
      console.error('Exception fetching customer bookings:', err);
      return { data: null, error: err.message || 'Network error fetching bookings' };
    }
  },

  /**
   * Fetches real reservations for a manager's assigned hotel from Supabase.
   * Row-level security guarantees only authorized hotel reservations are returned.
   */
  async fetchManagerReservations(hotelId, hotelSlug) {
    if (!hotelId && !hotelSlug) {
      return { data: [], error: null };
    }

    if (!isSupabaseConfigured) {
      // Offline fallback: check hotel-scoped storage
      const scopeKey = hotelSlug || hotelId;
      try {
        const raw = localStorage.getItem(`lodgekeys_mgr_reservations_${scopeKey}`);
        return { data: raw ? JSON.parse(raw) : [], error: null };
      } catch {
        return { data: [], error: null };
      }
    }

    try {
      let targetHotelId = hotelId;

      // If only slug provided, look up hotel ID
      if (!targetHotelId && hotelSlug) {
        const { data: hData, error: hErr } = await supabase
          .from('hotels')
          .select('id')
          .eq('slug', hotelSlug)
          .maybeSingle();

        if (hErr || !hData) {
          return { data: [], error: hErr?.message || 'Assigned hotel not found' };
        }
        targetHotelId = hData.id;
      }

      let query = supabase
        .from('bookings')
        .select(`
          id,
          booking_reference,
          customer_id,
          hotel_id,
          room_id,
          room_category_id,
          check_in_date,
          check_out_date,
          nights_count,
          rooms_count,
          guests_count,
          guest_full_name,
          guest_email,
          guest_phone,
          guest_special_requests,
          nightly_rate,
          room_subtotal,
          add_ons_total,
          tax_rate_pct,
          tax_amount,
          grand_total,
          payment_method,
          booking_status,
          checked_in_at,
          checked_out_at,
          cancelled_at,
          created_at,
          hotels:hotel_id (
            id,
            slug,
            name
          ),
          rooms:room_id (
            id,
            room_number,
            floor
          ),
          room_categories:room_category_id (
            id,
            name,
            slug
          )
        `)
        .order('created_at', { ascending: false });

      if (targetHotelId) {
        query = query.eq('hotel_id', targetHotelId);
      }

      const { data, error } = await query;

      if (error) {
        console.error('Error fetching manager reservations from Supabase:', error);
        return { data: null, error: error.message || 'Failed to load reservations' };
      }

      const mapped = (data || []).map(mapDatabaseBooking);
      return { data: mapped, error: null };
    } catch (err) {
      console.error('Exception fetching manager reservations:', err);
      return { data: null, error: err.message || 'Network error fetching reservations' };
    }
  },

  /**
   * Updates reservation operational status in Supabase and syncs associated physical room status.
   */
  async updateReservationStatus(reservationRefOrId, newStatus, hotelSlug = null) {
    const nowIso = new Date().toISOString();
    const todayDate = getHotelLocalDate();

    if (isSupabaseConfigured) {
      try {
        const updatePayload = {
          booking_status: newStatus,
          updated_at: nowIso,
          ...(newStatus === 'checked_in' ? { checked_in_at: nowIso } : {}),
          ...(newStatus === 'checked_out' ? { checked_out_at: nowIso } : {}),
          ...(newStatus === 'cancelled' ? { cancelled_at: nowIso } : {}),
        };

        const { data: updatedBookings, error: bErr } = await supabase
          .from('bookings')
          .update(updatePayload)
          .or(`booking_reference.eq.${reservationRefOrId},id.eq.${reservationRefOrId}`)
          .select('id, room_id, hotel_id, booking_status');

        if (bErr) {
          console.warn('Notice: Booking status update warning:', bErr.message);
        }

        // If booking was checked in, flip room status to occupied
        if (updatedBookings && updatedBookings[0]?.room_id) {
          const roomId = updatedBookings[0].room_id;
          let roomStatus = null;
          let extra = {};

          if (newStatus === 'checked_in') {
            roomStatus = 'occupied';
          } else if (newStatus === 'checked_out') {
            roomStatus = 'available';
            extra.last_cleaned_at = todayDate;
          } else if (newStatus === 'cancelled') {
            roomStatus = 'available';
          }

          if (roomStatus) {
            await supabase
              .from('rooms')
              .update({ operational_status: roomStatus, ...extra, updated_at: nowIso })
              .eq('id', roomId);
          }
        }
      } catch (err) {
        console.warn('Notice: updateReservationStatus Supabase warning:', err);
      }
    }

    return { success: true };
  },

  // Legacy local-storage helpers for offline/backward compatibility
  getCustomerBookings() {
    return [];
  },

  getManagerReservations() {
    return [];
  },

  saveManagerReservations(reservations, hotelSlug = null) {
    try {
      const key = hotelSlug ? `lodgekeys_mgr_reservations_${hotelSlug}` : STORAGE_KEYS.MANAGER_RESERVATIONS;
      localStorage.setItem(key, JSON.stringify(reservations));
      window.dispatchEvent(new Event('storage'));
      return reservations;
    } catch (e) {
      console.error('Failed saving manager reservations', e);
      return reservations;
    }
  },
};
