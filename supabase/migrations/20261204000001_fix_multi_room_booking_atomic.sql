-- ==============================================================================
-- HOTEL XPERIENCE — Proposed Migration: Multi-Room Atomic Booking & Allocation
-- ==============================================================================
-- REVIEW REQUIRED: Do not execute against production without explicit approval.
--
-- Fixes:
-- 1. Adds public.booking_rooms to track every physical room allocated to a booking,
--    backed by a PostgreSQL GiST exclusion constraint (room_id WITH =, stay_range WITH &&).
-- 2. Keeps booking_rooms synchronized on single-room inserts, room_id reassignments,
--    cancellations, check-ins, check-outs, expirations, or date updates.
-- 3. Updates check_room_availability() to verify both bookings and booking_rooms.
-- 4. Updates create_booking_atomic() to enforce category occupancy limits when
--    configured, lock and allocate all p_rooms_count physical rooms using
--    FOR UPDATE OF r SKIP LOCKED, reject with ERRCODE 23P01 if insufficient rooms
--    remain, and roll back atomically on any failure.
-- 5. Updates sync_category_rooms() to respect booking_rooms allocations and avoid
--    deleting rooms linked to active or historical bookings.
-- ==============================================================================

-- 1. Physical Room Allocation Table for Single & Multi-Room Bookings
CREATE TABLE IF NOT EXISTS public.booking_rooms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
    hotel_id UUID NOT NULL REFERENCES public.hotels(id) ON DELETE RESTRICT,
    room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE RESTRICT,
    check_in_date DATE NOT NULL,
    check_out_date DATE NOT NULL,
    stay_range DATERANGE GENERATED ALWAYS AS (daterange(check_in_date, check_out_date, '[)')) STORED,
    booking_status TEXT NOT NULL DEFAULT 'confirmed'
        CHECK (booking_status IN ('pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'expired')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_booking_room UNIQUE (booking_id, room_id),
    CONSTRAINT chk_booking_room_dates CHECK (check_out_date > check_in_date)
);

CREATE INDEX IF NOT EXISTS idx_booking_rooms_booking ON public.booking_rooms(booking_id);
CREATE INDEX IF NOT EXISTS idx_booking_rooms_room ON public.booking_rooms(room_id);
CREATE INDEX IF NOT EXISTS idx_booking_rooms_status ON public.booking_rooms(booking_status);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'exclude_overlapping_booking_rooms'
    ) THEN
        ALTER TABLE public.booking_rooms
        ADD CONSTRAINT exclude_overlapping_booking_rooms
        EXCLUDE USING gist (
            room_id WITH =,
            stay_range WITH &&
        )
        WHERE (booking_status IN ('pending', 'confirmed', 'checked_in'));
    END IF;
END;
$$;

-- Backfill existing bookings into booking_rooms safely
INSERT INTO public.booking_rooms (
    booking_id,
    hotel_id,
    room_id,
    check_in_date,
    check_out_date,
    booking_status,
    created_at,
    updated_at
)
SELECT
    b.id,
    b.hotel_id,
    b.room_id,
    b.check_in_date,
    b.check_out_date,
    b.booking_status,
    b.created_at,
    b.updated_at
FROM public.bookings b
WHERE b.room_id IS NOT NULL
ON CONFLICT (booking_id, room_id) DO NOTHING;

-- Enable RLS on booking_rooms
ALTER TABLE public.booking_rooms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "booking_rooms_select" ON public.booking_rooms;
CREATE POLICY "booking_rooms_select"
ON public.booking_rooms FOR SELECT
USING (
    EXISTS (
        SELECT 1
        FROM public.bookings b
        WHERE b.id = booking_rooms.booking_id
          AND (b.customer_id = auth.uid() OR public.has_hotel_access(b.hotel_id))
    )
);

DROP POLICY IF EXISTS "booking_rooms_admin_manage" ON public.booking_rooms;
CREATE POLICY "booking_rooms_admin_manage"
ON public.booking_rooms FOR ALL
USING (public.is_admin())
WITH CHECK (public.is_admin());

-- Keep booking_rooms synchronized with parent bookings inserts, room moves, status & dates
CREATE OR REPLACE FUNCTION public.sync_booking_rooms_on_booking_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.room_id IS NOT NULL THEN
            INSERT INTO public.booking_rooms (
                booking_id,
                hotel_id,
                room_id,
                check_in_date,
                check_out_date,
                booking_status,
                created_at,
                updated_at
            ) VALUES (
                NEW.id,
                NEW.hotel_id,
                NEW.room_id,
                NEW.check_in_date,
                NEW.check_out_date,
                NEW.booking_status,
                COALESCE(NEW.created_at, now()),
                COALESCE(NEW.updated_at, now())
            )
            ON CONFLICT (booking_id, room_id) DO NOTHING;
        END IF;
        RETURN NEW;
    END IF;

    -- Handle legitimate room_id reassignment on UPDATE
    IF OLD.room_id IS DISTINCT FROM NEW.room_id AND NEW.room_id IS NOT NULL THEN
        UPDATE public.booking_rooms
        SET room_id = NEW.room_id,
            booking_status = NEW.booking_status,
            check_in_date = NEW.check_in_date,
            check_out_date = NEW.check_out_date,
            updated_at = now()
        WHERE booking_id = NEW.id
          AND room_id = OLD.room_id;

        IF NOT FOUND THEN
            INSERT INTO public.booking_rooms (
                booking_id,
                hotel_id,
                room_id,
                check_in_date,
                check_out_date,
                booking_status,
                created_at,
                updated_at
            ) VALUES (
                NEW.id,
                NEW.hotel_id,
                NEW.room_id,
                NEW.check_in_date,
                NEW.check_out_date,
                NEW.booking_status,
                COALESCE(NEW.created_at, now()),
                now()
            )
            ON CONFLICT (booking_id, room_id) DO NOTHING;
        END IF;
    END IF;

    UPDATE public.booking_rooms
    SET booking_status = NEW.booking_status,
        check_in_date = NEW.check_in_date,
        check_out_date = NEW.check_out_date,
        updated_at = now()
    WHERE booking_id = NEW.id;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_booking_rooms ON public.bookings;
CREATE TRIGGER trg_sync_booking_rooms
AFTER INSERT OR UPDATE OF booking_status, check_in_date, check_out_date, room_id ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.sync_booking_rooms_on_booking_update();

-- 2. Update Availability Helper to Inspect Both bookings and booking_rooms
CREATE OR REPLACE FUNCTION public.check_room_availability(
    p_room_id UUID,
    p_check_in DATE,
    p_check_out DATE,
    p_exclude_booking_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT NOT EXISTS (
        SELECT 1
        FROM public.bookings b
        WHERE b.room_id = p_room_id
          AND b.booking_status IN ('pending', 'confirmed', 'checked_in')
          AND (p_exclude_booking_id IS NULL OR b.id != p_exclude_booking_id)
          AND b.stay_range && daterange(p_check_in, p_check_out, '[)')
    )
    AND NOT EXISTS (
        SELECT 1
        FROM public.booking_rooms br
        WHERE br.room_id = p_room_id
          AND br.booking_status IN ('pending', 'confirmed', 'checked_in')
          AND (p_exclude_booking_id IS NULL OR br.booking_id != p_exclude_booking_id)
          AND br.stay_range && daterange(p_check_in, p_check_out, '[)')
    );
$$;

-- 3. Update create_booking_atomic for True Multi-Room Locking & Atomic Allocation
CREATE OR REPLACE FUNCTION public.create_booking_atomic(
    p_hotel_id UUID,
    p_room_category_id UUID,
    p_check_in_date DATE,
    p_check_out_date DATE,
    p_guest_count INTEGER DEFAULT 1,
    p_guest_details JSONB DEFAULT '{}'::jsonb,
    p_add_on_ids TEXT[] DEFAULT '{}'::text[],
    p_payment_method TEXT DEFAULT 'hotel',
    p_rooms_count INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_customer_id UUID;
    v_hotel RECORD;
    v_category RECORD;
    v_nights INTEGER;
    v_rooms_count INTEGER;
    v_guest_count INTEGER;
    v_room_rec RECORD;
    v_room_ids UUID[] := ARRAY[]::UUID[];
    v_room_numbers TEXT[] := ARRAY[]::TEXT[];
    v_primary_room_id UUID;
    v_alloc_room_id UUID;
    v_room_numbers_display TEXT;
    v_room_label TEXT;
    v_nightly_rate NUMERIC(12,2);
    v_room_subtotal NUMERIC(12,2);
    v_add_ons_total NUMERIC(12,2) := 0.00;
    v_tax_rate_pct NUMERIC(5,2) := 5.00;
    v_commission_pct NUMERIC(5,2) := 10.00;
    v_tax_amount NUMERIC(12,2) := 0.00;
    v_grand_total NUMERIC(12,2);
    v_commission_amount NUMERIC(12,2);
    v_net_payout NUMERIC(12,2);
    v_ref_code TEXT;
    v_booking_id UUID;
    v_guest_name TEXT;
    v_guest_email TEXT;
    v_guest_phone TEXT;
    v_special_requests TEXT;
    v_payment_method TEXT;
    v_now TIMESTAMPTZ := now();
    v_itemized_addons JSONB := '[]'::jsonb;
BEGIN
    -- 0. Authentication Enforcement
    v_customer_id := auth.uid();
    IF v_customer_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required to complete a reservation.'
            USING ERRCODE = '42501';
    END IF;

    -- 1. Input & Date Validation
    IF p_check_in_date IS NULL OR p_check_out_date IS NULL THEN
        RAISE EXCEPTION 'Check-in and check-out dates are required.';
    END IF;

    IF p_check_out_date <= p_check_in_date THEN
        RAISE EXCEPTION 'Check-out date must be after check-in date.';
    END IF;

    v_nights := p_check_out_date - p_check_in_date;
    IF v_nights < 1 THEN
        RAISE EXCEPTION 'Booking duration must be at least 1 night.';
    END IF;

    v_rooms_count := COALESCE(p_rooms_count, 1);
    IF v_rooms_count < 1 OR v_rooms_count > 20 THEN
        RAISE EXCEPTION 'Requested room count must be between 1 and 20.';
    END IF;

    v_guest_count := GREATEST(1, COALESCE(p_guest_count, 1));

    -- 2. Fetch and Validate Hotel
    SELECT id, slug, name, address, location, is_published, is_delisted, is_deleted
    INTO v_hotel
    FROM public.hotels
    WHERE id = p_hotel_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target hotel not found: %', p_hotel_id;
    END IF;

    IF NOT v_hotel.is_published OR v_hotel.is_delisted OR v_hotel.is_deleted THEN
        RAISE EXCEPTION 'Hotel "%" is currently not accepting public reservations.', v_hotel.name;
    END IF;

    -- 3. Fetch and Validate Room Category
    SELECT id, slug, name, base_rate_nightly, max_guests, is_active
    INTO v_category
    FROM public.room_categories
    WHERE id = p_room_category_id AND hotel_id = p_hotel_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Selected room category not found for this property.';
    END IF;

    IF NOT v_category.is_active THEN
        RAISE EXCEPTION 'Selected room category "%" is currently inactive.', v_category.name;
    END IF;

    IF v_category.max_guests IS NOT NULL
       AND v_category.max_guests > 0
       AND v_guest_count > (v_category.max_guests * v_rooms_count) THEN
        RAISE EXCEPTION 'Guest count (% guest(s)) exceeds maximum occupancy (% guests across % room(s) in "%").',
            v_guest_count,
            (v_category.max_guests * v_rooms_count),
            v_rooms_count,
            v_category.name;
    END IF;

    v_nightly_rate := v_category.base_rate_nightly;

    -- 4. Lock and Allocate All Requested Physical Rooms Atomically
    FOR v_room_rec IN
        SELECT r.id, r.room_number
        FROM public.rooms r
        WHERE r.hotel_id = p_hotel_id
          AND r.category_id = v_category.id
          AND r.is_active = true
          AND r.operational_status NOT IN ('maintenance', 'out_of_order')
          AND NOT EXISTS (
              SELECT 1
              FROM public.bookings b
              WHERE b.room_id = r.id
                AND b.booking_status IN ('pending', 'confirmed', 'checked_in')
                AND b.stay_range && daterange(p_check_in_date, p_check_out_date, '[)')
          )
          AND NOT EXISTS (
              SELECT 1
              FROM public.booking_rooms br
              WHERE br.room_id = r.id
                AND br.booking_status IN ('pending', 'confirmed', 'checked_in')
                AND br.stay_range && daterange(p_check_in_date, p_check_out_date, '[)')
          )
        ORDER BY r.room_number ASC
        LIMIT v_rooms_count
        FOR UPDATE OF r SKIP LOCKED
    LOOP
        v_room_ids := array_append(v_room_ids, v_room_rec.id);
        v_room_numbers := array_append(v_room_numbers, v_room_rec.room_number);
    END LOOP;

    IF COALESCE(array_length(v_room_ids, 1), 0) < v_rooms_count THEN
        RAISE EXCEPTION 'Insufficient room inventory in "%" for % to % (% requested, % available).',
            v_category.name,
            p_check_in_date,
            p_check_out_date,
            v_rooms_count,
            COALESCE(array_length(v_room_ids, 1), 0)
            USING ERRCODE = '23P01';
    END IF;

    v_primary_room_id := v_room_ids[1];
    v_room_numbers_display := array_to_string(v_room_numbers, ', ');
    v_room_label := CASE
        WHEN v_rooms_count = 1 THEN 'Room ' || v_room_numbers[1]
        ELSE 'Rooms ' || v_room_numbers_display
    END;

    -- 5. Server-Authoritative Price Calculations
    v_room_subtotal := v_nightly_rate * v_nights * v_rooms_count;

    IF p_add_on_ids IS NOT NULL AND array_length(p_add_on_ids, 1) > 0 THEN
        SELECT
            COALESCE(SUM(s.price), 0.00),
            COALESCE(jsonb_agg(jsonb_build_object(
                'id', s.id,
                'title', s.title,
                'price', s.price,
                'priceFormatted', COALESCE(s.price_formatted, '₦' || to_char(s.price, 'FM999,999,999'))
            )), '[]'::jsonb)
        INTO v_add_ons_total, v_itemized_addons
        FROM public.add_on_services s
        WHERE s.id = ANY(p_add_on_ids)
          AND (s.hotel_id IS NULL OR s.hotel_id = p_hotel_id)
          AND s.is_active = true;
    END IF;

    SELECT
        COALESCE((value->>'tourismLevyVat')::numeric, 5.00),
        COALESCE((value->>'platformCommission')::numeric, 10.00)
    INTO v_tax_rate_pct, v_commission_pct
    FROM public.platform_settings
    WHERE key = 'platform_commission';

    v_tax_rate_pct := COALESCE(v_tax_rate_pct, 5.00);
    v_commission_pct := COALESCE(v_commission_pct, 10.00);

    v_tax_amount := ROUND(v_room_subtotal * (v_tax_rate_pct / 100.0), 2);
    v_grand_total := v_room_subtotal + v_add_ons_total + v_tax_amount;
    v_commission_amount := ROUND(v_grand_total * (v_commission_pct / 100.0), 2);
    v_net_payout := v_grand_total - v_commission_amount;

    -- 6. Generate Booking Reference (LK- + 8 characters)
    v_ref_code := 'LK-' || UPPER(SUBSTRING(MD5(RANDOM()::text || CLOCK_TIMESTAMP()::text) FROM 1 FOR 8));

    v_guest_name := COALESCE(NULLIF(TRIM(p_guest_details->>'fullName'), ''), NULLIF(TRIM(p_guest_details->>'full_name'), ''), 'Guest');
    v_guest_email := LOWER(COALESCE(NULLIF(TRIM(p_guest_details->>'email'), ''), 'guest@lodgekeys.com'));
    v_guest_phone := COALESCE(NULLIF(TRIM(p_guest_details->>'phone'), ''), '');
    v_special_requests := p_guest_details->>'specialRequests';

    v_payment_method := LOWER(COALESCE(p_payment_method, 'hotel'));
    IF v_payment_method NOT IN ('hotel', 'card', 'transfer') THEN
        v_payment_method := 'hotel';
    END IF;

    -- 7. Insert Booking Record
    INSERT INTO public.bookings (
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
        updated_at
    ) VALUES (
        v_ref_code,
        v_customer_id,
        p_hotel_id,
        v_primary_room_id,
        v_category.id,
        p_check_in_date,
        p_check_out_date,
        v_nights,
        v_rooms_count,
        v_guest_count,
        v_guest_count || ' Guest' || CASE WHEN v_guest_count > 1 THEN 's' ELSE '' END,
        v_guest_name,
        v_guest_email,
        v_guest_phone,
        v_special_requests,
        v_nightly_rate,
        v_room_subtotal,
        v_add_ons_total,
        v_tax_rate_pct,
        v_tax_amount,
        v_grand_total,
        v_payment_method,
        'confirmed',
        v_now,
        v_now
    )
    RETURNING id INTO v_booking_id;

    -- 7b. Insert All Allocated Physical Rooms into booking_rooms (protected by GiST exclusion constraint)
    FOREACH v_alloc_room_id IN ARRAY v_room_ids LOOP
        INSERT INTO public.booking_rooms (
            booking_id,
            hotel_id,
            room_id,
            check_in_date,
            check_out_date,
            booking_status,
            created_at,
            updated_at
        ) VALUES (
            v_booking_id,
            p_hotel_id,
            v_alloc_room_id,
            p_check_in_date,
            p_check_out_date,
            'confirmed',
            v_now,
            v_now
        )
        ON CONFLICT (booking_id, room_id) DO NOTHING;
    END LOOP;

    -- 8. Insert Itemized Add-Ons
    IF p_add_on_ids IS NOT NULL AND array_length(p_add_on_ids, 1) > 0 THEN
        INSERT INTO public.booking_add_ons (
            booking_id,
            service_id,
            service_title,
            unit_price,
            quantity,
            total_price
        )
        SELECT
            v_booking_id,
            s.id,
            s.title,
            s.price,
            1,
            s.price
        FROM public.add_on_services s
        WHERE s.id = ANY(p_add_on_ids)
          AND (s.hotel_id IS NULL OR s.hotel_id = p_hotel_id)
          AND s.is_active = true;
    END IF;

    -- 9. Insert Initial Payment Record
    INSERT INTO public.payments (
        booking_id,
        transaction_reference,
        amount,
        currency,
        payment_method,
        payment_status,
        is_verified,
        commission_pct,
        commission_amount,
        net_payout_amount,
        notes,
        created_at,
        updated_at
    ) VALUES (
        v_booking_id,
        'TXN-' || v_ref_code,
        v_grand_total,
        'NGN',
        v_payment_method,
        'pending',
        false,
        v_commission_pct,
        v_commission_amount,
        v_net_payout,
        'Automated booking checkout initialization',
        v_now,
        v_now
    );

    -- 10. Provision In-App Confirmation Notification for the Authenticated Customer
    INSERT INTO public.notifications (
        user_id,
        title,
        message,
        booking_reference,
        metadata,
        created_at
    ) VALUES (
        v_customer_id,
        'Booking Confirmed: ' || v_category.name || ' at ' || v_hotel.name,
        'Your reservation (' || v_ref_code || ') for ' || v_rooms_count || ' room(s) (' || v_room_label || ') has been confirmed.',
        v_ref_code,
        jsonb_build_object(
            'booking_id', v_booking_id,
            'booking_ref', v_ref_code,
            'hotel_id', p_hotel_id,
            'hotel_name', v_hotel.name,
            'room_number', v_room_numbers_display,
            'room_numbers', to_jsonb(v_room_numbers),
            'rooms_count', v_rooms_count,
            'check_in', p_check_in_date,
            'check_out', p_check_out_date,
            'nights', v_nights,
            'total_amount', v_grand_total,
            'status', 'confirmed'
        ),
        v_now
    );

    -- 11. Audit Log
    PERFORM public.log_audit_event(
        'BOOKING_CREATED_ATOMIC',
        'bookings',
        v_booking_id::text,
        jsonb_build_object(
            'booking_ref', v_ref_code,
            'hotel_slug', v_hotel.slug,
            'room_ids', to_jsonb(v_room_ids),
            'room_numbers', to_jsonb(v_room_numbers),
            'rooms_count', v_rooms_count,
            'grand_total', v_grand_total
        )
    );

    -- 12. Return Consolidated Booking Confirmation Payload
    RETURN jsonb_build_object(
        'success', true,
        'id', v_ref_code,
        'bookingId', v_booking_id,
        'bookingRef', v_ref_code,
        'hotelId', p_hotel_id,
        'hotelName', v_hotel.name,
        'hotelSlug', v_hotel.slug,
        'hotelAddress', COALESCE(v_hotel.address, v_hotel.location),
        'roomName', v_category.name,
        'roomNumber', v_room_label,
        'allocatedRoomNumber', v_room_numbers_display,
        'allocatedRoomNumbers', to_jsonb(v_room_numbers),
        'allocatedRoomIds', to_jsonb(v_room_ids),
        'dates', jsonb_build_object(
            'arrival', p_check_in_date,
            'departure', p_check_out_date,
            'nights', v_nights,
            'guests', v_guest_count || ' Guest' || CASE WHEN v_guest_count > 1 THEN 's' ELSE '' END,
            'roomsCount', v_rooms_count
        ),
        'guest', jsonb_build_object(
            'fullName', v_guest_name,
            'email', v_guest_email,
            'phone', v_guest_phone,
            'specialRequests', v_special_requests
        ),
        'addOns', v_itemized_addons,
        'nightlyRate', v_nightly_rate,
        'roomSubtotal', v_room_subtotal,
        'addOnsTotal', v_add_ons_total,
        'taxRatePct', v_tax_rate_pct,
        'taxAmount', v_tax_amount,
        'totalAmount', v_grand_total,
        'paymentMethod', v_payment_method,
        'status', 'confirmed',
        'createdAt', v_now
    );
END;
$$;

-- 4. Update sync_category_rooms() to Respect booking_rooms & Avoid FK Deletion Failures
CREATE OR REPLACE FUNCTION public.sync_category_rooms(
    p_hotel_id UUID,
    p_category_id UUID,
    p_desired_count INTEGER,
    p_room_prefix TEXT DEFAULT 'RM-'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_current_count INTEGER;
    v_remaining_count INTEGER;
    v_diff INTEGER;
    v_max_num INTEGER := 0;
    v_created INTEGER := 0;
    v_deleted INTEGER := 0;
    v_target_prefix TEXT;
    v_candidate_num TEXT;
    v_room_rec RECORD;
    v_has_history BOOLEAN;
BEGIN
    IF NOT public.has_hotel_access(p_hotel_id) THEN
        RAISE EXCEPTION 'Access denied: You do not manage this hotel.';
    END IF;

    v_target_prefix := COALESCE(NULLIF(TRIM(p_room_prefix), ''), 'RM-');
    IF NOT (v_target_prefix LIKE '%-' OR v_target_prefix LIKE '% ') THEN
        v_target_prefix := v_target_prefix || '-';
    END IF;

    SELECT COUNT(*) INTO v_current_count
    FROM public.rooms
    WHERE hotel_id = p_hotel_id AND category_id = p_category_id AND is_active = true;

    v_diff := GREATEST(0, COALESCE(p_desired_count, 0)) - v_current_count;

    IF v_diff > 0 THEN
        SELECT COALESCE(MAX(SUBSTRING(room_number FROM '[0-9]+')::integer), 0)
        INTO v_max_num
        FROM public.rooms
        WHERE hotel_id = p_hotel_id AND room_number LIKE v_target_prefix || '%';

        FOR i IN 1..v_diff LOOP
            v_max_num := v_max_num + 1;
            v_candidate_num := v_target_prefix || LPAD(v_max_num::text, 2, '0');

            WHILE EXISTS (SELECT 1 FROM public.rooms WHERE hotel_id = p_hotel_id AND room_number = v_candidate_num) LOOP
                v_max_num := v_max_num + 1;
                v_candidate_num := v_target_prefix || LPAD(v_max_num::text, 2, '0');
            END LOOP;

            INSERT INTO public.rooms (
                hotel_id,
                category_id,
                room_number,
                floor,
                operational_status,
                is_active
            ) VALUES (
                p_hotel_id,
                p_category_id,
                v_candidate_num,
                1,
                'available',
                true
            );
            v_created := v_created + 1;
        END LOOP;
    ELSIF v_diff < 0 THEN
        -- Only reduce rooms without active/upcoming allocations in either bookings or booking_rooms
        FOR v_room_rec IN (
            SELECT r.id, r.room_number
            FROM public.rooms r
            WHERE r.hotel_id = p_hotel_id
              AND r.category_id = p_category_id
              AND r.is_active = true
              AND NOT EXISTS (
                  SELECT 1 FROM public.bookings b
                  WHERE b.room_id = r.id
                    AND b.booking_status IN ('pending', 'confirmed', 'checked_in')
              )
              AND NOT EXISTS (
                  SELECT 1 FROM public.booking_rooms br
                  WHERE br.room_id = r.id
                    AND br.booking_status IN ('pending', 'confirmed', 'checked_in')
              )
            ORDER BY r.created_at DESC
            LIMIT ABS(v_diff)
        ) LOOP
            SELECT (
                EXISTS (SELECT 1 FROM public.bookings b WHERE b.room_id = v_room_rec.id)
                OR EXISTS (SELECT 1 FROM public.booking_rooms br WHERE br.room_id = v_room_rec.id)
            ) INTO v_has_history;

            IF v_has_history THEN
                -- Preserve referential integrity for historical bookings/booking_rooms
                UPDATE public.rooms
                SET is_active = false,
                    updated_at = now()
                WHERE id = v_room_rec.id;
            ELSE
                DELETE FROM public.rooms WHERE id = v_room_rec.id;
            END IF;
            v_deleted := v_deleted + 1;
        END LOOP;
    END IF;

    SELECT COUNT(*) INTO v_remaining_count
    FROM public.rooms
    WHERE hotel_id = p_hotel_id AND category_id = p_category_id AND is_active = true;

    UPDATE public.room_categories
    SET total_units = v_remaining_count, updated_at = now()
    WHERE id = p_category_id AND hotel_id = p_hotel_id;

    RETURN jsonb_build_object(
        'success', true,
        'categoryId', p_category_id,
        'desiredCount', p_desired_count,
        'createdRooms', v_created,
        'deletedRooms', v_deleted,
        'currentCount', v_remaining_count
    );
END;
$$;
