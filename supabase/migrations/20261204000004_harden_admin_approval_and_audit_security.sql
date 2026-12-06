-- ==============================================================================
-- HOTEL XPERIENCE — Corrective Migration: Admin Security, Audit Integrity &
--                   Genuine Inventory-Free Hotel Approval Workflow
-- ==============================================================================
-- REVIEW REQUIRED: Do NOT execute against production until reviewed and approved.
--
-- Scope:
-- 1. Hardens public.hotel_applications INSERT RLS so authenticated applicants
--    can only submit their own applications with status = 'pending' and clean
--    initial review fields (no pre-approved/declined or forged review metadata).
-- 2. Hardens public.audit_logs INSERT RLS and revokes direct PUBLIC/anon/
--    authenticated execution of public.log_audit_event() so ordinary users
--    cannot forge audit entries or impersonate actors, while preserving all
--    SECURITY DEFINER RPC/trigger audit logging and actor-verified admin logs.
-- 3. Updates public.hotels schema defaults/nullability where needed so newly
--    approved hotels do not receive fabricated ratings (5.0), placeholder
--    descriptions, or fake starting rates (40000).
-- 4. Adds partial unique index uq_hotel_managers_one_primary_per_user on
--    public.hotel_managers (user_id) WHERE is_primary = true to prevent
--    conflicting primary hotel assignments for any user.
-- 5. Updates public.approve_hotel_application() to:
--    - Require a valid linked applicant_user_id (removes unsafe email fallback).
--    - Verify profile existence and role eligibility; upgrade eligible roles
--      ('customer', 'pending_manager', 'pending_approval', 'manager') to
--      canonical 'hotel_manager'; keep existing 'hotel_manager' unchanged;
--      reject 'admin' or unsupported roles cleanly.
--    - Assign manager via uq_hotel_manager without conflicting primary hotels.
--    - Map ONLY genuine submitted hotel fields (no fake ratings, badges,
--      sub_tag, location, marketing headlines, fallback descriptions/addresses,
--      or placeholder images).
--    - Remove automatic creation of room_categories and physical rooms.
--    - Keep newly approved hotels without inventory unpublished
--      (is_published = false) while never unpublishing previously published
--      legitimate hotels or altering existing genuine inventory.
-- 6. Updates public.reject_hotel_application() to standardize on 'declined',
--    guard approved rows, and avoid email-based user lookups.
-- 7. Preserves legacy check constraint values and leaves the three applied
--    booking migrations (20261204000001-003) completely untouched.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Harden hotel_applications INSERT RLS Policy
-- ------------------------------------------------------------------------------
-- Restores status = 'pending' enforcement dropped in migration 20261020000007
-- and prevents applicants from supplying review timestamps, reviewers, or
-- pre-linked hotel IDs on creation. Uses SECURITY DEFINER public.is_admin()
-- (queries profiles) so there is zero RLS recursion on hotel_applications.

DROP POLICY IF EXISTS "hotel_applications_insert" ON public.hotel_applications;
CREATE POLICY "hotel_applications_insert"
ON public.hotel_applications FOR INSERT
WITH CHECK (
    public.is_admin()
    OR (
        auth.uid() IS NOT NULL
        AND applicant_user_id = auth.uid()
        AND status = 'pending'
        AND reviewed_at IS NULL
        AND reviewed_by IS NULL
        AND created_hotel_id IS NULL
        AND COALESCE(feedback, '') = ''
    )
);

-- ------------------------------------------------------------------------------
-- 2. Harden Audit Log Security (RLS + RPC Privilege Restriction)
-- ------------------------------------------------------------------------------
-- Keeps authoritative server-side derivation of actor_id and actor_role inside
-- public.log_audit_event(), revokes direct execution from non-privileged clients,
-- and restricts direct table inserts to verified admins matching auth.uid().
-- All SECURITY DEFINER RPCs (create_booking_atomic, cancel_customer_booking,
-- approve_hotel_application, reject_hotel_application, expire_stale_booking_holds)
-- execute log_audit_event() under their definer context without requiring client
-- permissions on audit_logs or direct RPC EXECUTE.

CREATE OR REPLACE FUNCTION public.log_audit_event(
    p_action_type TEXT,
    p_target_entity TEXT,
    p_target_id TEXT,
    p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_actor_id UUID;
    v_actor_role TEXT;
    v_log_id UUID;
BEGIN
    v_actor_id := auth.uid();

    IF v_actor_id IS NOT NULL THEN
        SELECT role INTO v_actor_role
        FROM public.profiles
        WHERE id = v_actor_id;

        v_actor_role := COALESCE(NULLIF(TRIM(v_actor_role), ''), 'authenticated');
    ELSE
        v_actor_role := 'system';
    END IF;

    INSERT INTO public.audit_logs (
        actor_id,
        actor_role,
        action_type,
        target_entity,
        target_id,
        metadata,
        created_at
    ) VALUES (
        v_actor_id,
        v_actor_role,
        p_action_type,
        p_target_entity,
        p_target_id,
        COALESCE(p_metadata, '{}'::jsonb),
        now()
    )
    RETURNING id INTO v_log_id;

    RETURN v_log_id;
END;
$$;

REVOKE ALL ON FUNCTION public.log_audit_event(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_audit_event(TEXT, TEXT, TEXT, JSONB) TO service_role;

DROP POLICY IF EXISTS "audit_logs_insert" ON public.audit_logs;
DROP POLICY IF EXISTS "audit_logs_insert_admin" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_admin"
ON public.audit_logs FOR INSERT
WITH CHECK (
    public.is_admin()
    AND actor_id = auth.uid()
    AND actor_role = 'admin'
);

-- ------------------------------------------------------------------------------
-- 3. Remove Fabricated Schema Defaults & Enforce Primary Manager Uniqueness
-- ------------------------------------------------------------------------------
-- Allow NULL rating, description, and starting_rate on public.hotels (and NULL
-- starting_rate on public.hotel_applications) so missing values remain NULL
-- rather than receiving synthetic defaults (5.0, 40000.00, or 0.00).
-- Existing CHECK (rating >= 1.0 AND rating <= 5.0) and CHECK (starting_rate >= 0)
-- permit NULL values while preserving existing genuine records untouched.

ALTER TABLE public.hotels
    ALTER COLUMN rating DROP NOT NULL,
    ALTER COLUMN rating SET DEFAULT NULL,
    ALTER COLUMN description DROP NOT NULL,
    ALTER COLUMN starting_rate DROP NOT NULL,
    ALTER COLUMN starting_rate SET DEFAULT NULL;

ALTER TABLE public.hotel_applications
    ALTER COLUMN starting_rate DROP NOT NULL,
    ALTER COLUMN starting_rate SET DEFAULT NULL;

-- Fail safely if any user currently holds conflicting primary hotel assignments;
-- otherwise enforce at most one primary hotel assignment per user alongside
-- uq_hotel_manager (hotel_id, user_id).
DO $$
DECLARE
    v_conflict_count INTEGER;
BEGIN
    SELECT COUNT(*) INTO v_conflict_count
    FROM (
        SELECT user_id
        FROM public.hotel_managers
        WHERE is_primary = true
        GROUP BY user_id
        HAVING COUNT(*) > 1
    ) duplicates;

    IF v_conflict_count > 0 THEN
        RAISE EXCEPTION 'Cannot create uq_hotel_managers_one_primary_per_user: % user(s) already have multiple primary hotel assignments in public.hotel_managers. Resolve duplicates before applying this migration.',
            v_conflict_count;
    END IF;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_hotel_managers_one_primary_per_user
        ON public.hotel_managers (user_id)
        WHERE is_primary = true;
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. Genuine Inventory-Free Hotel Approval & Strict Manager Assignment
-- ------------------------------------------------------------------------------
-- Canonical manager role: 'hotel_manager'
-- Existing constraint uq_hotel_manager UNIQUE (hotel_id, user_id) + partial
-- index uq_hotel_managers_one_primary_per_user protect hotel_managers integrity.

CREATE OR REPLACE FUNCTION public.approve_hotel_application(
    p_application_id UUID,
    p_admin_feedback TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_app RECORD;
    v_existing_hotel RECORD;
    v_hotel_id UUID;
    v_hotel_slug TEXT;
    v_clean_slug TEXT;
    v_slug_source TEXT;
    v_counter INTEGER := 1;
    v_normalized_category TEXT;
    v_submitted_name TEXT;
    v_submitted_area TEXT;
    v_submitted_address TEXT;
    v_submitted_description TEXT;
    v_submitted_tagline TEXT;
    v_submitted_rate NUMERIC(12,2);
    v_manager_user_id UUID;
    v_manager_role TEXT;
    v_has_genuine_inventory BOOLEAN := false;
    v_final_published BOOLEAN := false;
    v_has_other_primary BOOLEAN := false;
    v_assigned_as_primary BOOLEAN := false;
    v_now TIMESTAMPTZ := now();
BEGIN
    -- 1. Verify caller is platform administrator
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Access denied: Only administrators may approve hotel applications.';
    END IF;

    -- 2. Lock application record
    SELECT * INTO v_app
    FROM public.hotel_applications
    WHERE id = p_application_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Application not found with ID %', p_application_id;
    END IF;

    -- 3. Idempotency & state-transition guard
    IF v_app.status = 'approved' AND v_app.created_hotel_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'success', true,
            'message', 'Application has already been approved.',
            'hotelId', v_app.created_hotel_id,
            'status', 'approved'
        );
    END IF;

    IF v_app.status != 'pending' THEN
        RAISE EXCEPTION 'Application % cannot be approved because current status is "%".', p_application_id, v_app.status;
    END IF;

    -- 4. Require a genuine linked applicant account (never fall back to contact_email)
    IF v_app.applicant_user_id IS NULL THEN
        RAISE EXCEPTION 'Application % cannot be approved because applicant_user_id is NULL. Link a verified applicant account before approving.', p_application_id;
    END IF;

    SELECT id, role
    INTO v_manager_user_id, v_manager_role
    FROM public.profiles
    WHERE id = v_app.applicant_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Linked applicant profile (%) does not exist. A valid applicant profile is required before approval.', v_app.applicant_user_id;
    END IF;

    IF v_manager_role = 'admin' THEN
        RAISE EXCEPTION 'Administrator account (%) cannot be assigned as a hotel manager.', v_manager_user_id;
    END IF;

    IF v_manager_role IS NULL
       OR TRIM(v_manager_role) = ''
       OR v_manager_role NOT IN ('customer', 'pending_manager', 'pending_approval', 'manager', 'hotel_manager') THEN
        RAISE EXCEPTION 'Applicant account role "%" is missing or not eligible for hotel manager assignment.',
            COALESCE(v_manager_role, '<NULL>');
    END IF;

    -- 5. Validate genuine required hotel submission fields (never invent fake values)
    v_submitted_name := NULLIF(TRIM(v_app.name), '');
    v_submitted_area := NULLIF(TRIM(v_app.area), '');
    v_submitted_address := NULLIF(TRIM(v_app.address), '');
    v_submitted_description := NULLIF(TRIM(v_app.description), '');
    v_submitted_tagline := NULLIF(TRIM(v_app.room_types_overview), '');
    v_submitted_rate := CASE
        WHEN v_app.starting_rate IS NOT NULL AND v_app.starting_rate > 0 THEN v_app.starting_rate
        ELSE NULL
    END;

    IF v_submitted_name IS NULL THEN
        RAISE EXCEPTION 'Application % is missing required hotel name.', p_application_id;
    END IF;

    IF v_submitted_area IS NULL THEN
        RAISE EXCEPTION 'Application % is missing required hotel area.', p_application_id;
    END IF;

    IF v_submitted_address IS NULL THEN
        RAISE EXCEPTION 'Application % is missing required street address.', p_application_id;
    END IF;

    IF v_app.category IS NULL
       OR TRIM(v_app.category) = ''
       OR TRIM(v_app.category) NOT IN ('Resort', 'Luxury', 'Boutique', 'Eco-Lodge', 'Hotel', 'Apartment', 'Standard') THEN
        RAISE EXCEPTION 'Application % has missing or unsupported hotel category "%". Expected one of Resort, Luxury, Boutique, Eco-Lodge, Hotel, Apartment, Standard.',
            p_application_id, COALESCE(v_app.category, '<NULL>');
    END IF;
    v_normalized_category := TRIM(v_app.category);

    -- 6. Derive unique URL slug strictly from genuine submitted slug or name
    v_slug_source := COALESCE(NULLIF(TRIM(v_app.slug), ''), v_submitted_name);
    v_clean_slug := LOWER(REGEXP_REPLACE(v_slug_source, '[^a-zA-Z0-9]+', '-', 'g'));
    v_clean_slug := TRIM(BOTH '-' FROM v_clean_slug);
    IF v_clean_slug IS NULL OR v_clean_slug = '' THEN
        v_clean_slug := 'hotel-' || SUBSTRING(MD5(p_application_id::text) FROM 1 FOR 8);
    END IF;

    v_hotel_slug := v_clean_slug;
    WHILE EXISTS (
        SELECT 1
        FROM public.hotels
        WHERE slug = v_hotel_slug
          AND id != COALESCE(v_app.created_hotel_id, '00000000-0000-0000-0000-000000000000'::uuid)
    ) LOOP
        v_counter := v_counter + 1;
        v_hotel_slug := v_clean_slug || '-' || v_counter;
    END LOOP;

    -- 7. Create or update hotel record WITHOUT fabricating inventory or marketing content
    IF v_app.created_hotel_id IS NOT NULL THEN
        SELECT id, is_published, is_delisted, is_deleted
        INTO v_existing_hotel
        FROM public.hotels
        WHERE id = v_app.created_hotel_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Application % references missing created_hotel_id (%).', p_application_id, v_app.created_hotel_id;
        END IF;

        IF v_existing_hotel.is_deleted THEN
            RAISE EXCEPTION 'Hotel (%) referenced by application % is marked as deleted. Explicitly restore the hotel before approving this application.',
                v_existing_hotel.id, p_application_id;
        END IF;

        v_hotel_id := v_existing_hotel.id;

        SELECT EXISTS (
            SELECT 1
            FROM public.room_categories rc
            JOIN public.rooms r
              ON r.category_id = rc.id
             AND r.hotel_id = rc.hotel_id
            WHERE rc.hotel_id = v_hotel_id
              AND rc.is_active = true
              AND rc.base_rate_nightly > 0
              AND r.is_active = true
              AND COALESCE(r.operational_status, 'available') NOT IN ('maintenance', 'out_of_order')
        ) INTO v_has_genuine_inventory;

        -- Preserve previously published legitimate hotels; do not publish empty new hotels
        v_final_published := (v_existing_hotel.is_published OR v_has_genuine_inventory);

        UPDATE public.hotels
        SET
            name = v_submitted_name,
            slug = v_hotel_slug,
            area = v_submitted_area,
            address = v_submitted_address,
            category = v_normalized_category,
            starting_rate = COALESCE(v_submitted_rate, starting_rate),
            contact_email = COALESCE(NULLIF(TRIM(v_app.contact_email), ''), contact_email),
            contact_phone = COALESCE(NULLIF(TRIM(v_app.contact_phone), ''), contact_phone),
            website = COALESCE(NULLIF(TRIM(v_app.website), ''), website),
            description = COALESCE(v_submitted_description, description),
            tagline = COALESCE(v_submitted_tagline, tagline),
            amenities = COALESCE(v_app.facilities, amenities),
            is_published = v_final_published,
            updated_at = v_now
        WHERE id = v_hotel_id;
    ELSE
        v_has_genuine_inventory := false;
        v_final_published := false;

        INSERT INTO public.hotels (
            slug,
            name,
            area,
            address,
            category,
            rating,
            reviews_count,
            tagline,
            description,
            amenities,
            contact_email,
            contact_phone,
            website,
            starting_rate,
            is_published,
            is_delisted,
            is_deleted,
            created_at,
            updated_at
        ) VALUES (
            v_hotel_slug,
            v_submitted_name,
            v_submitted_area,
            v_submitted_address,
            v_normalized_category,
            NULL, -- Genuine rating only after verified guest reviews
            0,
            v_submitted_tagline,
            v_submitted_description,
            COALESCE(v_app.facilities, '{}'),
            NULLIF(TRIM(v_app.contact_email), ''),
            NULLIF(TRIM(v_app.contact_phone), ''),
            NULLIF(TRIM(v_app.website), ''),
            v_submitted_rate,
            false, -- Unpublished & unbookable until real room categories, rooms, and rates are configured
            false,
            false,
            v_now,
            v_now
        )
        RETURNING id INTO v_hotel_id;
    END IF;

    -- 8. Promote eligible manager role to canonical 'hotel_manager' & assign hotel safely
    IF v_manager_role IN ('customer', 'pending_manager', 'pending_approval', 'manager') THEN
        UPDATE public.profiles
        SET role = 'hotel_manager',
            updated_at = v_now
        WHERE id = v_manager_user_id;
    END IF;

    -- Check if manager already has a primary hotel assignment on a different property
    SELECT EXISTS (
        SELECT 1
        FROM public.hotel_managers
        WHERE user_id = v_manager_user_id
          AND hotel_id != v_hotel_id
          AND is_primary = true
    ) INTO v_has_other_primary;

    INSERT INTO public.hotel_managers (hotel_id, user_id, is_primary)
    VALUES (v_hotel_id, v_manager_user_id, NOT v_has_other_primary)
    ON CONFLICT ON CONSTRAINT uq_hotel_manager DO UPDATE SET
        is_primary = EXCLUDED.is_primary
    WHERE public.hotel_managers.is_primary IS DISTINCT FROM EXCLUDED.is_primary
    RETURNING is_primary INTO v_assigned_as_primary;

    IF v_assigned_as_primary IS NULL THEN
        SELECT is_primary
        INTO v_assigned_as_primary
        FROM public.hotel_managers
        WHERE hotel_id = v_hotel_id
          AND user_id = v_manager_user_id;
    END IF;

    -- 9. Update application status cleanly
    UPDATE public.hotel_applications
    SET
        status = 'approved',
        reviewed_at = v_now,
        reviewed_by = auth.uid(),
        feedback = COALESCE(p_admin_feedback, ''),
        created_hotel_id = v_hotel_id,
        updated_at = v_now
    WHERE id = p_application_id;

    -- 10. Notify linked manager
    INSERT INTO public.notifications (
        user_id,
        title,
        message,
        metadata,
        created_at
    ) VALUES (
        v_manager_user_id,
        'Hotel Application Approved: ' || v_submitted_name,
        CASE
            WHEN v_final_published THEN
                'Congratulations! Your listing application for ' || v_submitted_name || ' has been approved.'
            ELSE
                'Congratulations! Your listing application for ' || v_submitted_name || ' has been approved. Configure your genuine room categories, nightly rates, and physical room inventory in your Manager Dashboard before publishing.'
        END,
        jsonb_build_object(
            'applicationId', p_application_id,
            'hotelId', v_hotel_id,
            'hotelSlug', v_hotel_slug,
            'isPublished', v_final_published,
            'status', 'approved'
        ),
        v_now
    );

    -- 11. Trusted audit log entry
    PERFORM public.log_audit_event(
        'HOTEL_APPLICATION_APPROVED',
        'hotel_applications',
        p_application_id::text,
        jsonb_build_object(
            'hotel_id', v_hotel_id,
            'hotel_slug', v_hotel_slug,
            'name', v_submitted_name,
            'manager_user_id', v_manager_user_id,
            'previous_manager_role', v_manager_role,
            'assigned_as_primary', v_assigned_as_primary,
            'is_published', v_final_published,
            'admin_id', auth.uid()
        )
    );

    RETURN jsonb_build_object(
        'success', true,
        'message', CASE
            WHEN v_final_published THEN 'Application approved.'
            ELSE 'Application approved. Hotel remains unpublished until genuine room categories, rates, and rooms are configured.'
        END,
        'hotelId', v_hotel_id,
        'hotelSlug', v_hotel_slug,
        'isPublished', v_final_published,
        'managerLinked', true,
        'managerUserId', v_manager_user_id,
        'assignedAsPrimary', v_assigned_as_primary,
        'status', 'approved'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_hotel_application(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_hotel_application(UUID, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. Harden & Standardize Application Rejection Procedure ('declined')
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reject_hotel_application(
    p_application_id UUID,
    p_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_app RECORD;
    v_now TIMESTAMPTZ := now();
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Access denied: Only administrators may reject hotel applications.';
    END IF;

    SELECT * INTO v_app
    FROM public.hotel_applications
    WHERE id = p_application_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Application not found with ID %', p_application_id;
    END IF;

    IF v_app.status = 'approved' THEN
        RAISE EXCEPTION 'Application % cannot be declined because it has already been approved.', p_application_id;
    END IF;

    IF v_app.status IN ('declined', 'rejected') THEN
        RETURN jsonb_build_object(
            'success', true,
            'message', 'Application has already been declined.',
            'status', 'declined'
        );
    END IF;

    UPDATE public.hotel_applications
    SET
        status = 'declined',
        reviewed_at = v_now,
        reviewed_by = auth.uid(),
        feedback = COALESCE(p_reason, ''),
        updated_at = v_now
    WHERE id = p_application_id;

    -- Notify only verified applicant_user_id (no email-based user lookup)
    IF v_app.applicant_user_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.profiles WHERE id = v_app.applicant_user_id
    ) THEN
        INSERT INTO public.notifications (
            user_id,
            title,
            message,
            metadata,
            created_at
        ) VALUES (
            v_app.applicant_user_id,
            'Hotel Application Update: ' || v_app.name,
            'Your hotel listing application for ' || v_app.name || ' was not approved at this time.' ||
            CASE WHEN COALESCE(TRIM(p_reason), '') != '' THEN ' Reason: ' || TRIM(p_reason) ELSE '' END,
            jsonb_build_object(
                'applicationId', p_application_id,
                'status', 'declined',
                'reason', COALESCE(p_reason, '')
            ),
            v_now
        );
    END IF;

    PERFORM public.log_audit_event(
        'HOTEL_APPLICATION_DECLINED',
        'hotel_applications',
        p_application_id::text,
        jsonb_build_object(
            'name', v_app.name,
            'reason', COALESCE(p_reason, ''),
            'admin_id', auth.uid()
        )
    );

    RETURN jsonb_build_object(
        'success', true,
        'message', 'Application declined successfully.',
        'status', 'declined'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.reject_hotel_application(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_hotel_application(UUID, TEXT) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 6. Schema Comments Documenting Canonical Values (Legacy Values Retained)
-- ------------------------------------------------------------------------------
COMMENT ON CONSTRAINT profiles_role_check ON public.profiles IS
    'Canonical manager role is hotel_manager; legacy values (manager, pending_manager, pending_approval) retained for backward compatibility.';

COMMENT ON CONSTRAINT hotel_applications_status_check ON public.hotel_applications IS
    'Canonical application statuses are pending, approved, declined; legacy rejected retained for backward compatibility.';
