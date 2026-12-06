-- ==============================================================================
-- HOTEL XPERIENCE — Proposed Migration: Database-Level Booking Status Notifications
-- ==============================================================================
-- REVIEW REQUIRED: Do not execute against production without explicit approval.
--
-- Purpose:
-- Automatically creates persistent in-app notifications in public.notifications
-- for the booking's customer_id whenever booking_status changes (confirmed,
-- cancelled, checked_in, checked_out, expired, etc.), independent of manager
-- or customer client-side INSERT permissions.
--
-- Deduplication:
-- - Fires AFTER UPDATE OF booking_status (when OLD.booking_status IS DISTINCT FROM
--   NEW.booking_status), so it does NOT duplicate the initial confirmation
--   notification created on INSERT by create_booking_atomic().
-- - Also checks if an identical status notification for the booking was already
--   recorded in the current transaction window.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.notify_booking_status_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_hotel_name TEXT;
    v_room_number TEXT;
    v_room_label TEXT;
    v_title TEXT;
    v_message TEXT;
BEGIN
    IF NEW.customer_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF OLD.booking_status IS NOT DISTINCT FROM NEW.booking_status THEN
        RETURN NEW;
    END IF;

    SELECT name INTO v_hotel_name
    FROM public.hotels
    WHERE id = NEW.hotel_id;

    SELECT string_agg(r.room_number, ', ' ORDER BY r.room_number)
    INTO v_room_number
    FROM public.booking_rooms br
    JOIN public.rooms r ON r.id = br.room_id
    WHERE br.booking_id = NEW.id;

    IF v_room_number IS NULL AND NEW.room_id IS NOT NULL THEN
        SELECT room_number INTO v_room_number
        FROM public.rooms
        WHERE id = NEW.room_id;
    END IF;

    v_hotel_name := COALESCE(v_hotel_name, 'HOTEL XPERIENCE Property');
    v_room_label := CASE
        WHEN v_room_number IS NULL OR v_room_number = '' THEN 'your assigned room'
        WHEN position(',' in v_room_number) > 0 THEN 'Rooms ' || v_room_number
        ELSE 'Room ' || v_room_number
    END;

    CASE NEW.booking_status
        WHEN 'confirmed' THEN
            v_title := 'Booking Confirmed: ' || v_hotel_name;
            v_message := 'Your reservation (' || NEW.booking_reference || ') for ' || v_room_label ||
                         ' from ' || NEW.check_in_date || ' to ' || NEW.check_out_date || ' is confirmed.';
        WHEN 'cancelled' THEN
            v_title := 'Booking Cancelled: ' || v_hotel_name;
            v_message := 'Your reservation (' || NEW.booking_reference || ') for ' || v_room_label ||
                         ' has been cancelled. Dates have been released.';
        WHEN 'checked_in' THEN
            v_title := 'Checked In: ' || v_hotel_name;
            v_message := 'Welcome to ' || v_hotel_name || '! You are checked in under reservation ' ||
                         NEW.booking_reference || ' (' || v_room_label || ').';
        WHEN 'checked_out' THEN
            v_title := 'Checked Out: ' || v_hotel_name;
            v_message := 'Thank you for staying at ' || v_hotel_name || '. Check-out for reservation ' ||
                         NEW.booking_reference || ' is complete.';
        WHEN 'expired' THEN
            v_title := 'Reservation Hold Expired: ' || v_hotel_name;
            v_message := 'Your temporary hold for reservation ' || NEW.booking_reference || ' has expired.';
        ELSE
            v_title := 'Booking Status Updated: ' || v_hotel_name;
            v_message := 'Your reservation (' || NEW.booking_reference || ') status is now "' || NEW.booking_status || '".';
    END CASE;

    IF EXISTS (
        SELECT 1
        FROM public.notifications n
        WHERE n.user_id = NEW.customer_id
          AND n.booking_reference = NEW.booking_reference
          AND n.metadata->>'booking_id' = NEW.id::text
          AND n.metadata->>'status' = NEW.booking_status
          AND n.created_at = now()
    ) THEN
        RETURN NEW;
    END IF;

    INSERT INTO public.notifications (
        user_id,
        title,
        message,
        booking_reference,
        metadata,
        created_at
    ) VALUES (
        NEW.customer_id,
        v_title,
        v_message,
        NEW.booking_reference,
        jsonb_build_object(
            'booking_id', NEW.id,
            'booking_ref', NEW.booking_reference,
            'hotel_id', NEW.hotel_id,
            'hotel_name', v_hotel_name,
            'room_number', COALESCE(v_room_number, ''),
            'rooms_count', NEW.rooms_count,
            'check_in', NEW.check_in_date,
            'check_out', NEW.check_out_date,
            'nights', NEW.nights_count,
            'total_amount', NEW.grand_total,
            'payment_method', NEW.payment_method,
            'status', NEW.booking_status
        ),
        now()
    );

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_booking_status_change ON public.bookings;
CREATE TRIGGER trg_notify_booking_status_change
AFTER UPDATE OF booking_status ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.notify_booking_status_change();
