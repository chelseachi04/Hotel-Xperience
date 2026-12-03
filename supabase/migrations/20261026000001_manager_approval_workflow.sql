-- ============================================================================
-- HOTEL XPERIENCE: Manager Approval Workflow & Role Constraints
-- ============================================================================

-- 1. Allow 'manager', 'pending_manager', 'pending_approval' alongside 'hotel_manager' in public.profiles
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
    CHECK (role IN ('customer', 'hotel_manager', 'manager', 'pending_manager', 'pending_approval', 'admin'));

-- 2. Allow 'rejected' status alongside 'declined' in public.hotel_applications
ALTER TABLE public.hotel_applications DROP CONSTRAINT IF EXISTS hotel_applications_status_check;
ALTER TABLE public.hotel_applications ADD CONSTRAINT hotel_applications_status_check
    CHECK (status IN ('pending', 'approved', 'declined', 'rejected'));

