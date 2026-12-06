-- ==============================================================================
-- HOTEL XPERIENCE — Proposed Migration: Booking RLS & Integrity Hardening
-- ==============================================================================
-- REVIEW REQUIRED: Do not execute against production without explicit approval.
--
-- Fixes:
-- 1. Prevents unauthenticated users and customers from directly inserting arbitrary
--    rows into public.bookings (all customer bookings must run through create_booking_atomic).
-- 2. Restricts bookings_update RLS policy so customers can only transition their
--    own pending/confirmed bookings to 'cancelled'.
-- 3. Adds BEFORE UPDATE trigger trg_enforce_booking_update_integrity to prevent
--    customers from altering pricing, room assignments, dates, or setting status
--    to privileged values such as 'checked_in'.
-- 4. Provides server-side cancel_customer_booking() RPC for validated cancellation.
-- ==============================================================================

-- 1. Restrict create_booking_atomic execution to authenticated users
REVOKE ALL ON FUNCTION public.create_booking_atomic(
    UUID, UUID, DATE, DATE, INTEGER, JSONB, TEXT[], TEXT, INTEGER
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_booking_atomic(
    UUID, UUID, DATE, DATE, INTEGER, JSONB, TEXT[], TEXT, INTEGER
) TO authenticated;

-- 2. Block Direct Arbitrary INSERT into public.bookings by Unauthenticated or Customer Clients
DROP POLICY IF EXISTS "bookings_insert_customer" ON public.bookings;
DROP POLICY IF EXISTS "bookings_insert_authorized_staff" ON public.bookings;
CREATE POLICY "bookings_insert_authorized_staff"
ON public.bookings FOR INSERT
WITH CHECK (
    public.has_hotel_access(hotel_id)
);

-- 3. Restrict bookings UPDATE RLS Policy
DROP POLICY IF EXISTS "bookings_update" ON public.bookings;
CREATE POLICY "bookings_update"
ON public.bookings FOR UPDATE
USING (
    (customer_id = auth.uid() AND booking_status IN ('pending', 'confirmed'))
    OR public.has_hotel_access(hotel_id)
)
WITH CHECK (
    (customer_id = auth.uid() AND booking_status = 'cancelled')
    OR public.has_hotel_access(hotel_id)
);

-- 4. Enforce Column-Level & State-Transition Integrity on public.bookings Updates
CREATE OR REPLACE FUNCTION public.enforce_booking_update_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_jwt_role TEXT := COALESCE(
        NULLIF(auth.role(), ''),
        NULLIF(current_setting('request.jwt.claim.role', true), ''),
        ''
    );
    v_has_jwt BOOLEAN := NULLIF(current_setting('request.jwt.claims', true), '') IS NOT NULL;
    v_is_staff BOOLEAN := false;
BEGIN
    -- Allow trusted service_role operations and internal PostgreSQL maintenance (cron/SQL editor),
    -- while strictly rejecting unauthenticated PostgREST (anon) callers.
    IF v_jwt_role = 'service_role'
       OR (v_uid IS NULL AND NOT v_has_jwt AND session_user IN ('postgres', 'supabase_admin')) THEN
        RETURN NEW;
    END IF;

    IF v_uid IS NOT NULL THEN
        v_is_staff := public.has_hotel_access(OLD.hotel_id);
    END IF;

    -- Platform admins and assigned hotel managers
    IF v_is_staff THEN
        IF NOT public.is_admin() THEN
            -- Prevent transitions out of terminal booking states
            IF OLD.booking_status IN ('cancelled', 'expired', 'checked_out')
               AND NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
                RAISE EXCEPTION 'Invalid status transition from "%" to "%".', OLD.booking_status, NEW.booking_status;
            END IF;

            -- Enforce valid operational status transitions for non-admin hotel managers
            IF NEW.booking_status IS DISTINCT FROM OLD.booking_status THEN
                IF (OLD.booking_status = 'pending' AND NEW.booking_status NOT IN ('confirmed', 'cancelled', 'expired'))
                   OR (OLD.booking_status = 'confirmed' AND NEW.booking_status NOT IN ('checked_in', 'cancelled'))
                   OR (OLD.booking_status = 'checked_in' AND NEW.booking_status NOT IN ('checked_out', 'cancelled')) THEN
                    RAISE EXCEPTION 'Invalid status transition from "%" to "%".', OLD.booking_status, NEW.booking_status;
                END IF;
            END IF;

            -- Managers cannot alter booking identity, hotel assignment, schedule, quantities,
            -- payment method, or financial amounts without an authorized recalculation workflow.
            IF NEW.id IS DISTINCT FROM OLD.id
               OR NEW.booking_reference IS DISTINCT FROM OLD.booking_reference
               OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
               OR NEW.hotel_id IS DISTINCT FROM OLD.hotel_id
               OR NEW.room_category_id IS DISTINCT FROM OLD.room_category_id
               OR NEW.check_in_date IS DISTINCT FROM OLD.check_in_date
               OR NEW.check_out_date IS DISTINCT FROM OLD.check_out_date
               OR NEW.nights_count IS DISTINCT FROM OLD.nights_count
               OR NEW.rooms_count IS DISTINCT FROM OLD.rooms_count
               OR NEW.guests_count IS DISTINCT FROM OLD.guests_count
               OR NEW.guests_display IS DISTINCT FROM OLD.guests_display
               OR NEW.nightly_rate IS DISTINCT FROM OLD.nightly_rate
               OR NEW.room_subtotal IS DISTINCT FROM OLD.room_subtotal
               OR NEW.add_ons_total IS DISTINCT FROM OLD.add_ons_total
               OR NEW.tax_rate_pct IS DISTINCT FROM OLD.tax_rate_pct
               OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount
               OR NEW.grand_total IS DISTINCT FROM OLD.grand_total
               OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
               OR NEW.hold_expires_at IS DISTINCT FROM OLD.hold_expires_at
               OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
                RAISE EXCEPTION 'Access denied: Managers cannot alter protected booking schedule, property, quantity, or financial fields.';
            END IF;

            -- Room reassignment is only permitted before check-in and within the same property
            IF NEW.room_id IS DISTINCT FROM OLD.room_id THEN
                IF OLD.booking_status NOT IN ('pending', 'confirmed') THEN
                    RAISE EXCEPTION 'Access denied: Room assignment can only be changed before check-in.';
                END IF;
                IF NOT EXISTS (
                    SELECT 1
                    FROM public.rooms r
                    WHERE r.id = NEW.room_id
                      AND r.hotel_id = OLD.hotel_id
                      AND r.is_active = true
                ) THEN
                    RAISE EXCEPTION 'Invalid room reassignment: target room does not belong to this property or is inactive.';
                END IF;
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    -- Customer or unauthenticated update checks
    IF v_uid IS NULL OR OLD.customer_id IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Access denied: You do not own this booking.';
    END IF;

    -- Customers may ONLY cancel a pending or confirmed booking
    IF OLD.booking_status NOT IN ('pending', 'confirmed') THEN
        RAISE EXCEPTION 'Booking cannot be cancelled because its current status is "%".', OLD.booking_status;
    END IF;

    IF NEW.booking_status IS DISTINCT FROM 'cancelled' THEN
        RAISE EXCEPTION 'Access denied: Customers may only cancel their own bookings.';
    END IF;

    -- Customers must NOT alter pricing, room assignment, dates, ownership, or immutable metadata
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.booking_reference IS DISTINCT FROM OLD.booking_reference
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.hotel_id IS DISTINCT FROM OLD.hotel_id
       OR NEW.room_id IS DISTINCT FROM OLD.room_id
       OR NEW.room_category_id IS DISTINCT FROM OLD.room_category_id
       OR NEW.check_in_date IS DISTINCT FROM OLD.check_in_date
       OR NEW.check_out_date IS DISTINCT FROM OLD.check_out_date
       OR NEW.nights_count IS DISTINCT FROM OLD.nights_count
       OR NEW.rooms_count IS DISTINCT FROM OLD.rooms_count
       OR NEW.guests_count IS DISTINCT FROM OLD.guests_count
       OR NEW.guests_display IS DISTINCT FROM OLD.guests_display
       OR NEW.nightly_rate IS DISTINCT FROM OLD.nightly_rate
       OR NEW.room_subtotal IS DISTINCT FROM OLD.room_subtotal
       OR NEW.add_ons_total IS DISTINCT FROM OLD.add_ons_total
       OR NEW.tax_rate_pct IS DISTINCT FROM OLD.tax_rate_pct
       OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount
       OR NEW.grand_total IS DISTINCT FROM OLD.grand_total
       OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
       OR NEW.checked_in_at IS DISTINCT FROM OLD.checked_in_at
       OR NEW.checked_out_at IS DISTINCT FROM OLD.checked_out_at
       OR NEW.hold_expires_at IS DISTINCT FROM OLD.hold_expires_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'Access denied: Customers cannot modify protected booking fields, room assignments, or pricing.';
    END IF;

    -- Force DB-generated cancellation timestamp
    NEW.cancelled_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_booking_update_integrity ON public.bookings;
CREATE TRIGGER trg_enforce_booking_update_integrity
BEFORE UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_update_integrity();

-- 5. Server-Side Customer Cancellation RPC
CREATE OR REPLACE FUNCTION public.cancel_customer_booking(
    p_booking_id UUID,
    p_reason TEXT DEFAULT 'Cancelled by guest'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_booking RECORD;
    v_now TIMESTAMPTZ := now();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    SELECT * INTO v_booking
    FROM public.bookings
    WHERE id = p_booking_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Booking not found.';
    END IF;

    IF v_booking.customer_id IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Access denied: You can only cancel your own bookings.';
    END IF;

    IF v_booking.booking_status NOT IN ('pending', 'confirmed') THEN
        RAISE EXCEPTION 'This booking cannot be cancelled because its status is "%".', v_booking.booking_status;
    END IF;

    UPDATE public.bookings
    SET booking_status = 'cancelled',
        cancelled_at = v_now,
        cancellation_reason = COALESCE(NULLIF(TRIM(p_reason), ''), 'Cancelled by guest'),
        updated_at = v_now
    WHERE id = p_booking_id;

    PERFORM public.log_audit_event(
        'BOOKING_CANCELLED_BY_CUSTOMER',
        'bookings',
        p_booking_id::text,
        jsonb_build_object(
            'booking_ref', v_booking.booking_reference,
            'reason', COALESCE(NULLIF(TRIM(p_reason), ''), 'Cancelled by guest')
        )
    );

    RETURN jsonb_build_object(
        'success', true,
        'id', v_booking.id,
        'booking_reference', v_booking.booking_reference,
        'booking_status', 'cancelled',
        'cancelled_at', v_now
    );
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_customer_booking(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_customer_booking(UUID, TEXT) TO authenticated;

-- 6. Restrict Internal Hold-Expiration Routine from Public/Customer Invocation
REVOKE ALL ON FUNCTION public.expire_stale_booking_holds() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_stale_booking_holds() TO service_role;
