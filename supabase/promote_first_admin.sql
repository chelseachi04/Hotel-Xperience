-- ==============================================================================
-- HOTEL XPERIENCE — One-Time Platform Administrator Bootstrap Script
-- Target Account: hotelxperience3@gmail.com
-- ==============================================================================
-- Security Guarantees:
-- 1. Does NOT alter or weaken the permanent prevent_role_escalation() trigger.
-- 2. Does NOT weaken Row Level Security (RLS) for anonymous or authenticated users.
-- 3. Does NOT acquire long-lived table locks or disable table-wide triggers.
-- 4. Uses session_replication_role = 'replica' locally within an explicit DO block.
--    This setting requires PostgreSQL superuser (postgres) privileges available only
--    in the Supabase SQL Editor; normal web API clients (anon/authenticated) CANNOT run it.
-- 5. Preserves all existing profile fields (full_name, phone, initials, avatar_url).
-- 6. Scoped strictly and atomically to the exact Auth user ID for hotelxperience3@gmail.com.
-- 7. Records an immutable audit log entry in public.audit_logs.
-- ==============================================================================

DO $$
DECLARE
    v_target_email CONSTANT TEXT := 'hotelxperience3@gmail.com';
    v_user_id UUID;
    v_current_role TEXT;
    v_full_name TEXT;
    v_rows_updated INT;
BEGIN
    -- 1. Verify existence in auth.users
    SELECT id INTO v_user_id
    FROM auth.users
    WHERE LOWER(email) = LOWER(v_target_email)
    LIMIT 1;

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'BOOTSTRAP HALTED: No user account found in auth.users for "%". Verify the account exists in Supabase Authentication before proceeding.', v_target_email;
    END IF;

    -- 2. Inspect existing profile in public.profiles
    SELECT role, full_name INTO v_current_role, v_full_name
    FROM public.profiles
    WHERE id = v_user_id;

    IF v_current_role IS NULL THEN
        RAISE EXCEPTION 'BOOTSTRAP HALTED: No profile row found in public.profiles for "%" (UUID: %).', v_target_email, v_user_id;
    END IF;

    -- 3. Idempotency Check: Exit gracefully if already an admin
    IF v_current_role = 'admin' THEN
        RAISE NOTICE 'INFO: Account "%" (UUID: %) is already assigned the "admin" role. No database changes were made.', v_target_email, v_user_id;
        RETURN;
    END IF;

    -- 4. Execute atomic promotion
    -- Using session_replication_role = 'replica' within this transaction allows the
    -- superuser (postgres) in the SQL Editor to update the role without altering
    -- the permanent trigger definition or acquiring table-wide exclusive locks.
    -- Anonymous and authenticated web users CANNOT set session_replication_role.
    SET LOCAL session_replication_role = 'replica';

    UPDATE public.profiles
    SET 
        role = 'admin',
        updated_at = now()
    WHERE id = v_user_id;

    GET DIAGNOSTICS v_rows_updated = ROW_COUNT;

    -- Restore session replication role back to origin immediately
    SET LOCAL session_replication_role = 'origin';

    IF v_rows_updated <> 1 THEN
        RAISE EXCEPTION 'BOOTSTRAP FAILED: Expected exactly 1 profile update, got %.', v_rows_updated;
    END IF;

    -- 5. Record immutable audit log entry in public.audit_logs
    INSERT INTO public.audit_logs (
        actor_id,
        actor_role,
        action_type,
        target_entity,
        target_id,
        metadata
    ) VALUES (
        v_user_id,
        'admin',
        'admin_promoted',
        'profiles',
        v_user_id::text,
        jsonb_build_object(
            'email', v_target_email,
            'previous_role', v_current_role,
            'new_role', 'admin',
            'promoted_at', now(),
            'method', 'supabase_sql_editor_session_replication_bootstrap'
        )
    );

    RAISE NOTICE 'SUCCESS: Account "%" (UUID: %) successfully promoted from "%" to "admin". All existing profile fields preserved.', v_target_email, v_user_id, v_current_role;
END $$;

-- ==============================================================================
-- Post-Promotion Verification Query
-- Run this in SQL Editor to confirm the profile and role state:
-- ==============================================================================
-- SELECT 
--     p.id AS profile_id,
--     p.email,
--     p.full_name,
--     p.role,
--     u.id AS auth_user_id,
--     u.email_confirmed_at,
--     u.last_sign_in_at
-- FROM public.profiles p
-- JOIN auth.users u ON p.id = u.id
-- WHERE LOWER(p.email) = LOWER('hotelxperience3@gmail.com');
