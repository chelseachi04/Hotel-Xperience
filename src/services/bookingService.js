import { STORAGE_KEYS } from './storageKeys.js';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient.js';
import { calculateNightsBetween, getHotelLocalDate } from '../utils/dateUtils.js';

export { getHotelLocalDate };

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
  // Tax applies to room subtotal only (add-ons are tax-free, matching create_booking_atomic)
  const taxAmount = taxRatePct > 0 ? Math.round((roomSubtotal * taxRatePct) / 100) : 0;
  const grandTotal = roomSubtotal + addOnsTotal + taxAmount;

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
 * Maps a database row from public.bookings into a client booking object.
 */
export function mapDatabaseBooking(row) {
  if (!row) return null;

  // Collect all physical rooms allocated via booking_rooms (fallback to primary row.rooms)
  const allocRoomObjs = Array.isArray(row.booking_rooms)
    ? row.booking_rooms
        .map((br) => br?.rooms || (br?.room_id ? { id: br.room_id, room_number: null } : null))
        .filter((rm) => rm && (rm.room_number || rm.id))
    : [];

  const uniqueRoomsMap = new Map();
  for (const rm of allocRoomObjs) {
    const key = rm.id || rm.room_number;
    if (key && !uniqueRoomsMap.has(key)) {
      uniqueRoomsMap.set(key, rm);
    }
  }
  if (uniqueRoomsMap.size === 0 && row.rooms && (row.rooms.id || row.rooms.room_number)) {
    uniqueRoomsMap.set(row.rooms.id || row.rooms.room_number, row.rooms);
  }

  const allocatedRooms = Array.from(uniqueRoomsMap.values()).sort((a, b) =>
    String(a.room_number || '').localeCompare(String(b.room_number || ''), undefined, { numeric: true })
  );
  const allocatedRoomNumbers = allocatedRooms.map((r) => r.room_number).filter(Boolean);
  const allocatedRoomIds = allocatedRooms.map((r) => r.id).filter(Boolean);
  const allocatedRoomDisplay = allocatedRoomNumbers.join(', ');

  const roomNumber =
    allocatedRoomNumbers.length > 1
      ? `Rooms ${allocatedRoomDisplay}`
      : allocatedRoomNumbers.length === 1
      ? `Room ${allocatedRoomNumbers[0]}`
      : (row.room_number || row.room || 'Room Unassigned');

  const roomName = row.room_categories?.name || row.roomTier || row.roomName || 'Standard Room';
  const guestsCount = Number(row.guests_count || row.dates?.guests || 1);
  const roomsCount = Math.max(1, Number(row.rooms_count || row.dates?.roomsCount || allocatedRoomNumbers.length || 1));

    const arr = row.check_in_date || row.dates?.arrival || '';
    const dep = row.check_out_date || row.dates?.departure || '';
    let computedNights = Number(row.nights_count || row.dates?.nights || 0);
    if (!computedNights && arr && dep) {
      computedNights = calculateNightsBetween(arr, dep);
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
      room: allocatedRoomDisplay || row.rooms?.room_number || row.room || '—',
      roomTier: roomName,
      allocatedRoomNumber: allocatedRoomDisplay || row.rooms?.room_number || row.allocatedRoomNumber || null,
      allocatedRoomNumbers,
      allocatedRoomIds,
      roomsCount,
      guestsCount,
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
        guests: guestsCount,
        roomsCount,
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
   * Checks real room inventory and date-overlap availability for a hotel & room category
   * using public.rooms and the server-side SECURITY DEFINER check_room_availability RPC.
   */
  async checkCategoryAvailability({ hotelId, categoryId, checkInDate, checkOutDate }) {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!isSupabaseConfigured || !uuidRegex.test(String(hotelId || '')) || !uuidRegex.test(String(categoryId || ''))) {
      return { checkedFromDatabase: false, totalRooms: 0, availableRooms: 0, error: null };
    }
    if (!checkInDate || !checkOutDate || calculateNightsBetween(checkInDate, checkOutDate) < 1) {
      return { checkedFromDatabase: false, totalRooms: 0, availableRooms: 0, error: null };
    }

    try {
      const { data: rooms, error: roomsErr } = await supabase
        .from('rooms')
        .select('id, room_number, operational_status, is_active')
        .eq('hotel_id', hotelId)
        .eq('category_id', categoryId)
        .eq('is_active', true)
        .not('operational_status', 'in', '(maintenance,out_of_order)');

      if (roomsErr) {
        return { checkedFromDatabase: false, totalRooms: 0, availableRooms: 0, error: roomsErr.message };
      }

      const activeRooms = rooms || [];
      if (activeRooms.length === 0) {
        return { checkedFromDatabase: true, totalRooms: 0, availableRooms: 0, error: null };
      }

      const checks = await Promise.all(
        activeRooms.map((rm) =>
          supabase.rpc('check_room_availability', {
            p_room_id: rm.id,
            p_check_in: checkInDate,
            p_check_out: checkOutDate,
          })
        )
      );

      let availableCount = 0;
      for (const res of checks) {
        if (!res.error && res.data === true) {
          availableCount += 1;
        }
      }

      return {
        checkedFromDatabase: true,
        totalRooms: activeRooms.length,
        availableRooms: availableCount,
        error: null,
      };
    } catch (err) {
      return { checkedFromDatabase: false, totalRooms: 0, availableRooms: 0, error: err.message };
    }
  },

  /**
   * Cancels a customer's own pending/confirmed booking in Supabase and records a real notification.
   */
  async cancelCustomerBooking({ bookingUuid, bookingRef, customerId, hotelName, roomNumber, reason = 'Cancelled by guest' }) {
    if (!isSupabaseConfigured) {
      return { success: false, error: 'Supabase is not configured.' };
    }
    if (!customerId || (!bookingUuid && !bookingRef)) {
      return { success: false, error: 'Missing booking or customer identifier.' };
    }

    try {
      let cancelledRow = null;

      // 1. Prefer server-side cancel_customer_booking RPC when deployed
      if (bookingUuid) {
        const { data: rpcData, error: rpcErr } = await supabase.rpc('cancel_customer_booking', {
          p_booking_id: bookingUuid,
          p_reason: reason,
        });

        if (!rpcErr && rpcData?.success) {
          cancelledRow = {
            id: rpcData.id || bookingUuid,
            booking_reference: rpcData.booking_reference || bookingRef,
            booking_status: 'cancelled',
          };
        } else if (rpcErr && !String(rpcErr.message || '').toLowerCase().includes('function') && !String(rpcErr.code || '').includes('PGRST202')) {
          return { success: false, error: rpcErr.message || 'Failed to cancel booking.' };
        }
      }

      // 2. Fallback to guarded direct update when RPC is not yet deployed
      const nowIso = new Date().toISOString();
      if (!cancelledRow) {
        let query = supabase
          .from('bookings')
          .update({
            booking_status: 'cancelled',
            cancelled_at: nowIso,
            cancellation_reason: reason,
            updated_at: nowIso,
          })
          .eq('customer_id', customerId)
          .in('booking_status', ['pending', 'confirmed']);

        if (bookingUuid) {
          query = query.eq('id', bookingUuid);
        } else {
          query = query.eq('booking_reference', bookingRef);
        }

        const { data: updatedRows, error: updateErr } = await query.select('id, booking_reference, booking_status, room_id');

        if (updateErr) {
          return { success: false, error: updateErr.message };
        }
        if (!updatedRows || updatedRows.length === 0) {
          return { success: false, error: 'Booking could not be cancelled (it may already be cancelled or checked in).' };
        }
        cancelledRow = updatedRows[0];
      }

      const ref = cancelledRow.booking_reference || bookingRef || cancelledRow.id;

      // 3. Deduplicate: only insert cancellation notification if DB trigger has not already created one
      const { data: existingNotifs } = await supabase
        .from('notifications')
        .select('id')
        .eq('user_id', customerId)
        .eq('booking_reference', ref)
        .ilike('title', '%Cancelled%')
        .limit(1);

      if (!existingNotifs || existingNotifs.length === 0) {
        await supabase.from('notifications').insert({
          user_id: customerId,
          title: `Booking Cancelled: ${hotelName || 'Reservation'}`,
          message: `Your reservation (${ref})${roomNumber ? ` for ${roomNumber}` : ''} has been cancelled. The room dates have been released back to inventory.`,
          booking_reference: ref,
          metadata: {
            booking_id: cancelledRow.id,
            booking_ref: ref,
            status: 'cancelled',
            reason,
          },
          created_at: nowIso,
        });
      }

      return { success: true, booking: cancelledRow };
    } catch (err) {
      return { success: false, error: err.message || 'Failed to cancel booking.' };
    }
  },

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
          booking_rooms (
            id,
            room_id,
            booking_status,
            rooms:room_id (
              id,
              room_number,
              floor
            )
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
          booking_rooms (
            id,
            room_id,
            booking_status,
            rooms:room_id (
              id,
              room_number,
              floor
            )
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
          .select('id, room_id, hotel_id, booking_status, booking_rooms ( room_id )');

        if (bErr) {
          console.warn('Notice: Booking status update warning:', bErr.message);
          return { success: false, error: bErr.message };
        }

        // Sync operational status across every physical room allocated to the booking
        const updatedRow = updatedBookings && updatedBookings[0];
        if (updatedRow) {
          const targetRoomIds = Array.from(
            new Set([
              ...(Array.isArray(updatedRow.booking_rooms)
                ? updatedRow.booking_rooms.map((br) => br?.room_id).filter(Boolean)
                : []),
              updatedRow.room_id,
            ].filter(Boolean))
          );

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

          if (roomStatus && targetRoomIds.length > 0) {
            await supabase
              .from('rooms')
              .update({ operational_status: roomStatus, ...extra, updated_at: nowIso })
              .in('id', targetRoomIds);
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
