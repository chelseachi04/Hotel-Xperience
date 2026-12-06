import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';

export const DEFAULT_PLATFORM_SETTINGS = {
  platformCommission: 10,
  tourismLevyVat: 5,
  supportEmail: '',
  supportPhone: '',
};

/**
 * Formats a `public.audit_logs` record into a readable UI summary without fabricating data.
 */
export function formatAuditLogEntry(row) {
  if (!row) return null;
  const action = String(row.action_type || 'event').replace(/_/g, ' ');
  const entity = String(row.target_entity || 'record').replace(/_/g, ' ');
  const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  const actorLabel = row.actor_role ? `[${row.actor_role}]` : '[system]';

  let type = 'generic';
  if (entity.includes('application')) type = 'application';
  else if (entity.includes('booking')) type = 'booking';
  else if (entity.includes('hotel') || entity.includes('room')) type = 'hotel';
  else if (entity.includes('payment') || entity.includes('settlement')) type = 'payout';
  else if (entity.includes('profile') || entity.includes('user')) type = 'user';

  const contextHint =
    meta.hotel_name ||
    meta.hotelName ||
    meta.booking_reference ||
    meta.reason ||
    row.target_id ||
    '';

  const text = contextHint
    ? `${actorLabel} ${action} on ${entity} (${contextHint})`
    : `${actorLabel} ${action} on ${entity}`;

  return {
    id: row.id,
    type,
    actionType: row.action_type,
    targetEntity: row.target_entity,
    targetId: row.target_id,
    actorId: row.actor_id,
    actorRole: row.actor_role,
    metadata: meta,
    text,
    time: row.created_at,
  };
}

export const adminService = {
  /**
   * Fetches real reservations from `public.bookings` + `public.booking_rooms` allocations.
   */
  async getBookingsAsync() {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase is not configured.');
    }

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
        created_at,
        hotels:hotel_id ( id, slug, name ),
        room_categories:room_category_id ( id, name, base_rate_nightly ),
        rooms:room_id ( id, room_number ),
        payments ( id, payment_status, payment_method, is_verified, created_at ),
        booking_rooms (
          id,
          room_id,
          check_in_date,
          check_out_date,
          booking_status,
          rooms:room_id ( id, room_number, operational_status )
        )
      `)
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(error.message || 'Failed to load bookings from database.');
    }

    return (Array.isArray(data) ? data : []).map((b) => {
      const allocRooms = Array.isArray(b.booking_rooms)
        ? b.booking_rooms
            .filter((br) => br?.rooms?.room_number)
            .map((br) => ({
              id: br.room_id,
              bookingRoomId: br.id,
              roomNumber: br.rooms.room_number,
              operationalStatus: br.rooms.operational_status,
              status: br.booking_status,
            }))
        : [];

      const fallbackRoomNumber = b.rooms?.room_number ? [b.rooms.room_number] : [];
      const roomNumbers =
        allocRooms.length > 0 ? allocRooms.map((r) => r.roomNumber) : fallbackRoomNumber;

      const roomDisplay = roomNumbers.length > 0 ? roomNumbers.join(', ') : 'Unassigned';

      const paymentRows = Array.isArray(b.payments) ? [...b.payments] : [];
      paymentRows.sort((a, c) => {
        const aScore = a?.is_verified || a?.payment_status === 'verified' || a?.payment_status === 'manually_recorded' ? 1 : 0;
        const cScore = c?.is_verified || c?.payment_status === 'verified' || c?.payment_status === 'manually_recorded' ? 1 : 0;
        if (cScore !== aScore) return cScore - aScore;
        return new Date(c?.created_at || 0).getTime() - new Date(a?.created_at || 0).getTime();
      });
      const primaryPayment = paymentRows[0] || null;
      const derivedPaymentStatus =
        primaryPayment?.payment_status ||
        (b.payment_method === 'hotel' ? 'pay at hotel' : 'unrecorded');

      return {
        id: b.booking_reference || b.id,
        uuid: b.id,
        bookingRef: b.booking_reference || b.id,
        customerId: b.customer_id,
        hotelId: b.hotel_id,
        hotelName: b.hotels?.name || 'Property',
        hotelSlug: b.hotels?.slug || '',
        roomCategoryId: b.room_category_id,
        roomTier: b.room_categories?.name || 'Room',
        room: roomDisplay,
        roomNumbers,
        allocatedRooms: allocRooms,
        roomsCount: Number(b.rooms_count) || Math.max(roomNumbers.length, 1),
        guestsCount: Number(b.guests_count) || 1,
        guestsDisplay: b.guests_display || `${Number(b.guests_count) || 1} Guest(s)`,
        guestName: b.guest_full_name || 'Guest',
        guestEmail: b.guest_email || '',
        guestPhone: b.guest_phone || '',
        guestSpecialRequests: b.guest_special_requests || '',
        arrival: b.check_in_date,
        departure: b.check_out_date,
        nights: Number(b.nights_count) || 1,
        nightlyRate: Number(b.nightly_rate) || 0,
        roomSubtotal: Number(b.room_subtotal) || 0,
        addOnsTotal: Number(b.add_ons_total) || 0,
        taxRatePct: Number(b.tax_rate_pct) || 0,
        taxAmount: Number(b.tax_amount) || 0,
        total: Number(b.grand_total) || 0,
        status: b.booking_status || 'confirmed',
        paymentMethod: primaryPayment?.payment_method || b.payment_method || 'hotel',
        paymentStatus: derivedPaymentStatus,
        createdAt: b.created_at,
      };
    });
  },

  /**
   * Fetches real `public.payments` and `public.settlements` ledger data.
   */
  async getFinancialsAsync() {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase is not configured.');
    }

    const [paymentsRes, settlementsRes] = await Promise.all([
      supabase
        .from('payments')
        .select(`
          id,
          booking_id,
          transaction_reference,
          amount,
          currency,
          payment_method,
          payment_status,
          is_verified,
          verification_channel,
          verified_at,
          commission_pct,
          commission_amount,
          net_payout_amount,
          notes,
          created_at,
          bookings:booking_id (
            id,
            booking_reference,
            guest_full_name,
            booking_status,
            hotel_id,
            hotels:hotel_id ( id, slug, name )
          )
        `)
        .order('created_at', { ascending: false }),
      supabase
        .from('settlements')
        .select(`
          id,
          hotel_id,
          reference_code,
          period_start,
          period_end,
          gross_amount,
          commission_deducted,
          net_disbursed,
          settlement_status,
          paid_at,
          proof_reference,
          created_at,
          hotels:hotel_id ( id, slug, name )
        `)
        .order('created_at', { ascending: false }),
    ]);

    if (paymentsRes.error) {
      throw new Error(paymentsRes.error.message || 'Failed to load payment records.');
    }
    if (settlementsRes.error) {
      throw new Error(settlementsRes.error.message || 'Failed to load settlement records.');
    }

    const payments = (paymentsRes.data || []).map((p) => ({
      id: p.id,
      bookingId: p.booking_id,
      bookingRef: p.bookings?.booking_reference || p.booking_id,
      hotelName: p.bookings?.hotels?.name || 'Property',
      hotelSlug: p.bookings?.hotels?.slug || '',
      guestName: p.bookings?.guest_full_name || 'Guest',
      bookingStatus: p.bookings?.booking_status || '',
      transactionReference: p.transaction_reference || '—',
      amount: Number(p.amount) || 0,
      currency: p.currency || 'NGN',
      paymentMethod: p.payment_method || '—',
      paymentStatus: p.payment_status || 'pending',
      isVerified: Boolean(p.is_verified),
      verificationChannel: p.verification_channel || null,
      verifiedAt: p.verified_at || null,
      commissionPct: p.commission_pct !== null && p.commission_pct !== undefined ? Number(p.commission_pct) : null,
      commissionAmount: p.commission_amount !== null && p.commission_amount !== undefined ? Number(p.commission_amount) : null,
      netPayoutAmount: p.net_payout_amount !== null && p.net_payout_amount !== undefined ? Number(p.net_payout_amount) : null,
      notes: p.notes || '',
      createdAt: p.created_at,
    }));

    const settlements = (settlementsRes.data || []).map((s) => ({
      id: s.id,
      hotelId: s.hotel_id,
      hotelName: s.hotels?.name || 'Property',
      referenceCode: s.reference_code,
      periodStart: s.period_start,
      periodEnd: s.period_end,
      grossAmount: Number(s.gross_amount) || 0,
      commissionDeducted: Number(s.commission_deducted) || 0,
      netDisbursed: Number(s.net_disbursed) || 0,
      settlementStatus: s.settlement_status || 'pending',
      paidAt: s.paid_at || null,
      proofReference: s.proof_reference || '',
      createdAt: s.created_at,
    }));

    return { payments, settlements };
  },

  /**
   * Fetches real administrative & platform activity from `public.audit_logs`.
   */
  async getAuditLogsAsync(limit = 30) {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase is not configured.');
    }

    const { data, error } = await supabase
      .from('audit_logs')
      .select('id, actor_id, actor_role, action_type, target_entity, target_id, metadata, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      throw new Error(error.message || 'Failed to load audit logs.');
    }

    return (Array.isArray(data) ? data : []).map(formatAuditLogEntry).filter(Boolean);
  },

  /**
   * Fetches persistent notifications for the authenticated admin user from `public.notifications`.
   */
  async getNotificationsAsync(userId, limit = 25) {
    if (!userId || !isSupabaseConfigured) return [];

    const { data, error } = await supabase
      .from('notifications')
      .select('id, user_id, title, message, booking_reference, metadata, is_read, read_at, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      throw new Error(error.message || 'Failed to load notifications.');
    }

    return (Array.isArray(data) ? data : []).map((n) => ({
      id: n.id,
      title: n.title,
      message: n.message,
      bookingReference: n.booking_reference || null,
      metadata: n.metadata || {},
      isRead: Boolean(n.is_read),
      readAt: n.read_at || null,
      createdAt: n.created_at,
    }));
  },

  async markNotificationReadAsync(notificationId) {
    if (!notificationId || !isSupabaseConfigured) return;
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('id', notificationId);

    if (error) {
      throw new Error(error.message || 'Failed to mark notification as read.');
    }
  },

  async markAllNotificationsReadAsync(userId) {
    if (!userId || !isSupabaseConfigured) return;
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('is_read', false);

    if (error) {
      throw new Error(error.message || 'Failed to mark notifications as read.');
    }
  },

  /**
   * Fetches `platform_commission` configuration from `public.platform_settings`.
   * Schema defaults in create_booking_atomic() are 10% commission and 5% tourism levy/VAT if unset.
   */
  async getPlatformSettingsAsync() {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase is not configured.');
    }

    const { data, error } = await supabase
      .from('platform_settings')
      .select('key, value, description, updated_at')
      .eq('key', 'platform_commission')
      .maybeSingle();

    if (error) {
      throw new Error(error.message || 'Failed to load platform settings.');
    }

    const val = data?.value && typeof data.value === 'object' ? data.value : {};
    return {
      ...val,
      platformCommission:
        val.platformCommission !== undefined && val.platformCommission !== null
          ? Number(val.platformCommission)
          : DEFAULT_PLATFORM_SETTINGS.platformCommission,
      tourismLevyVat:
        val.tourismLevyVat !== undefined && val.tourismLevyVat !== null
          ? Number(val.tourismLevyVat)
          : DEFAULT_PLATFORM_SETTINGS.tourismLevyVat,
      supportEmail: val.supportEmail || '',
      supportPhone: val.supportPhone || '',
      isPersisted: Boolean(data),
      updatedAt: data?.updated_at || null,
    };
  },

  async savePlatformSettingsAsync(settings, updatedBy) {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase is not configured.');
    }

    const commission = Number(settings?.platformCommission);
    const levy = Number(settings?.tourismLevyVat);
    if (!Number.isFinite(commission) || commission < 0 || commission > 30) {
      throw new Error('Platform commission must be between 0% and 30%.');
    }
    if (!Number.isFinite(levy) || levy < 0 || levy > 15) {
      throw new Error('Tourism levy / VAT must be between 0% and 15%.');
    }

    // Fetch existing platform_commission record so unrelated keys (e.g. escrowHoldDays, autoPublishApproved)
    // and existing description metadata are preserved cleanly across partial updates.
    const { data: existingRow, error: existingErr } = await supabase
      .from('platform_settings')
      .select('value, description')
      .eq('key', 'platform_commission')
      .maybeSingle();

    if (existingErr) {
      throw new Error(existingErr.message || 'Failed to read existing platform settings before saving.');
    }

    const existingValue =
      existingRow?.value && typeof existingRow.value === 'object' ? existingRow.value : {};

    const valuePayload = {
      ...existingValue,
      platformCommission: commission,
      tourismLevyVat: levy,
      supportEmail: String(settings?.supportEmail || '').trim(),
      supportPhone: String(settings?.supportPhone || '').trim(),
    };

    const { data, error } = await supabase
      .from('platform_settings')
      .upsert(
        {
          key: 'platform_commission',
          value: valuePayload,
          description:
            existingRow?.description ||
            'Platform commission rate, tourism levy/VAT rate, and operations contact metadata.',
          updated_by: updatedBy || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      )
      .select('key, value, updated_at')
      .single();

    if (error) {
      throw new Error(error.message || 'Failed to save platform settings.');
    }

    return {
      ...valuePayload,
      isPersisted: true,
      updatedAt: data?.updated_at || new Date().toISOString(),
    };
  },
};
