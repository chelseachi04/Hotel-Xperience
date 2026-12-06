import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { emailService } from './emailService';

/**
 * Safety gate: must remain `false` until production has applied
 * `supabase/migrations/20261204000004_harden_admin_approval_and_audit_security.sql`
 * (inventory-free approval, NULL rating/starting_rate, unpublished draft default).
 */
export const SAFE_APPROVAL_MIGRATION_004_APPLIED = false;

export const VALID_HOTEL_CATEGORIES = [
  'Resort',
  'Luxury',
  'Boutique',
  'Eco-Lodge',
  'Hotel',
  'Apartment',
  'Standard',
];

export const applicationService = {
  /**
   * Fetch all hotel applications authoritatively from public.hotel_applications.
   * Propagates database/RLS errors visibly rather than returning stale local cache.
   */
  async getApplicationsAsync() {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase is not configured.');
    }

    const { data, error } = await supabase
      .from('hotel_applications')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(error.message || 'Failed to load hotel applications.');
    }

    return (Array.isArray(data) ? data : []).map((item) => ({
      id: item.id,
      referenceNumber: item.reference_code || item.reference_number || item.id,
      name: item.name,
      slug: item.slug || '',
      ownerName: item.owner_name,
      applicantRole: item.applicant_role || null,
      applicantUserId: item.applicant_user_id || null,
      contactEmail: item.contact_email,
      contactPhone: item.contact_phone,
      alternativePhone: item.alternative_phone || '',
      preferredContactMethod: item.preferred_contact_method || 'email',
      area: item.area,
      address: item.address || '',
      nearbyLandmark: item.nearby_landmark || '',
      googleMapsUrl: item.google_maps_url || '',
      locationNotes: item.location_notes || '',
      category: item.category,
      yearEstablished: item.year_established || '',
      businessRegStatus: item.business_reg_status || '',
      businessRegNumber: item.business_reg_number || '',
      website: item.website || '',
      startingRate:
        item.starting_rate !== null && item.starting_rate !== undefined && Number(item.starting_rate) > 0
          ? Number(item.starting_rate)
          : null,
      totalRooms:
        item.total_rooms !== null && item.total_rooms !== undefined && Number(item.total_rooms) > 0
          ? Number(item.total_rooms)
          : null,
      roomTypesOverview: item.room_types_overview || '',
      facilities: Array.isArray(item.facilities) ? item.facilities : [],
      additionalServicesNotes: item.additional_services_notes || '',
      businessRegDoc: item.business_reg_doc || null,
      operatingPermitDoc: item.operating_permit_doc || null,
      fireSafetyDoc: item.fire_safety_doc || null,
      proofOfOwnershipDoc: item.proof_of_ownership_doc || null,
      description: item.description || '',
      status: item.status || 'pending',
      submittedAt: item.submitted_at || item.created_at,
      reviewedAt: item.reviewed_at || null,
      reviewedBy: item.reviewed_by || null,
      feedback: item.feedback || '',
      createdHotelId: item.created_hotel_id || null,
    }));
  },

  /**
   * Generate a short-lived signed URL for a private document stored in the `hotel-documents` bucket.
   */
  async getDocumentSignedUrlAsync(filePath, expiresInSeconds = 300) {
    if (!filePath || typeof filePath !== 'string') {
      throw new Error('Document storage path is missing.');
    }
    const cleanPath = filePath.trim();
    if (/^https?:\/\//i.test(cleanPath)) {
      return cleanPath;
    }
    if (!isSupabaseConfigured) {
      throw new Error('Supabase is not configured.');
    }

    const { data, error } = await supabase.storage
      .from('hotel-documents')
      .createSignedUrl(cleanPath, expiresInSeconds);

    if (error || !data?.signedUrl) {
      throw new Error(error?.message || 'Unable to generate secure signed URL for document.');
    }
    return data.signedUrl;
  },

  /**
   * Legacy synchronous accessor retained as empty stub (no localStorage source of truth).
   */
  getApplications() {
    return [];
  },

  /**
   * Submit a new hotel listing application.
   * Requires an active authenticated Supabase session and derives applicant_user_id
   * strictly from the authenticated user. Persists only genuine submitted data.
   */
  async submitApplicationAsync(formData) {
    if (!isSupabaseConfigured) {
      throw new Error('Application submission requires a configured Supabase backend.');
    }

    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr || !sessionData?.session) {
      throw new Error('Authentication required. Please verify your email and sign in before submitting a hotel application.');
    }

    const { data: userData, error: userErr } = await supabase.auth.getUser();
    const authUser = userData?.user;
    if (userErr || !authUser?.id) {
      throw new Error('Active authenticated session could not be verified. Please sign in again.');
    }

    const cleanHotelName = (formData.name || '').trim();
    const cleanOwnerName = (formData.ownerName || '').trim();
    const cleanPhone = (formData.contactPhone || '').trim();
    const cleanArea =
      formData.area && formData.area !== 'Select Property Location' ? formData.area.trim() : '';
    const cleanAddress = (formData.address || '').trim();
    const cleanCategory = (formData.category || '').trim();
    const cleanDescription = (formData.description || '').trim() || null;

    if (!cleanHotelName) throw new Error('Official hotel / lodge name is required.');
    if (!cleanOwnerName) throw new Error('Manager / contact person name is required.');
    if (!cleanPhone) throw new Error('Manager WhatsApp / phone number is required.');
    if (!cleanArea) throw new Error('Property area / location is required.');
    if (!cleanAddress) throw new Error('Property street address is required.');

    if (!VALID_HOTEL_CATEGORIES.includes(cleanCategory)) {
      throw new Error(
        `Unsupported hotel category "${cleanCategory || 'empty'}". Supported categories: ${VALID_HOTEL_CATEGORIES.join(', ')}.`
      );
    }

    const rawRoomsStr = String(formData.totalRooms ?? '').trim();
    const parsedRooms = Number(rawRoomsStr);
    if (!rawRoomsStr || !Number.isInteger(parsedRooms) || parsedRooms < 1) {
      throw new Error('Total rooms available must be a whole number of at least 1.');
    }

    const rawRateStr = String(formData.startingRate ?? '').replace(/,/g, '').trim();
    let parsedRate = null;
    if (rawRateStr !== '') {
      const cleanedRate = Number(rawRateStr.replace(/[^0-9.]/g, ''));
      if (!Number.isFinite(cleanedRate) || cleanedRate <= 0) {
        throw new Error('Starting nightly rate must be a positive amount in ₦, or leave blank if not yet configured.');
      }
      parsedRate = cleanedRate;
    }

    const safeContactEmail = (formData.contactEmail || authUser.email || '').trim().toLowerCase();
    if (!safeContactEmail || !/\S+@\S+\.\S+/.test(safeContactEmail)) {
      throw new Error('A valid contact email address from your authenticated account is required.');
    }

    const derivedSlug = cleanHotelName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!derivedSlug) {
      throw new Error('Hotel name must contain alphanumeric characters to generate a valid identifier.');
    }

    // Check for duplicate pending applications by the same authenticated applicant
    const { data: existingPending, error: dupErr } = await supabase
      .from('hotel_applications')
      .select('id, name, slug')
      .eq('applicant_user_id', authUser.id)
      .eq('status', 'pending');

    if (dupErr) {
      throw new Error(dupErr.message || 'Unable to verify existing pending applications.');
    }

    const duplicateMatch = (existingPending || []).find(
      (app) =>
        (app.slug && app.slug.toLowerCase() === derivedSlug) ||
        (app.name && app.name.trim().toLowerCase() === cleanHotelName.toLowerCase())
    );
    if (duplicateMatch) {
      throw new Error(
        `You already have a pending application for "${duplicateMatch.name}" under administrator review.`
      );
    }

    // Generate unique application reference: APP-YYYY-XXXX
    const year = new Date().getFullYear();
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const referenceNumber = `APP-${year}-${code}`;

    const recordToInsert = {
      reference_code: referenceNumber,
      reference_number: referenceNumber,
      slug: derivedSlug,
      applicant_user_id: authUser.id,
      name: cleanHotelName,
      owner_name: cleanOwnerName,
      applicant_role: (formData.applicantRole || 'hotel_manager').trim(),
      contact_email: safeContactEmail,
      contact_phone: cleanPhone,
      alternative_phone: formData.alternativePhone?.trim() || null,
      preferred_contact_method: 'phone',
      is_authorized: true,
      area: cleanArea,
      address: cleanAddress,
      nearby_landmark: formData.nearbyLandmark?.trim() || null,
      google_maps_url: formData.googleMapsUrl?.trim() || null,
      location_notes: formData.locationNotes?.trim() || null,
      category: cleanCategory,
      year_established: formData.yearEstablished?.trim() || null,
      business_reg_status: formData.businessRegStatus || 'unregistered',
      business_reg_number: formData.businessRegNumber?.trim() || null,
      website: formData.website?.trim() || null,
      starting_rate: parsedRate,
      total_rooms: parsedRooms,
      room_types_overview: formData.roomTypesOverview?.trim() || null,
      facilities: Array.isArray(formData.facilities) ? formData.facilities : [],
      additional_services_notes: formData.additionalServicesNotes?.trim() || null,
      business_reg_doc: formData.businessRegDoc || null,
      operating_permit_doc: formData.operatingPermitDoc || null,
      fire_safety_doc: formData.fireSafetyDoc || null,
      proof_of_ownership_doc: formData.proofOfOwnershipDoc || null,
      description: cleanDescription,
      declaration_agreed: true,
      status: 'pending',
    };

    const { data: savedRecord, error: insertErr } = await supabase
      .from('hotel_applications')
      .insert(recordToInsert)
      .select('*')
      .single();

    if (insertErr || !savedRecord) {
      throw new Error(
        insertErr?.message || 'Could not submit hotel application to the database. Please verify your details and try again.'
      );
    }

    const normalizedApp = {
      id: savedRecord.id,
      referenceNumber: savedRecord.reference_number || savedRecord.reference_code || referenceNumber,
      name: savedRecord.name,
      slug: savedRecord.slug || derivedSlug,
      ownerName: savedRecord.owner_name,
      applicantRole: savedRecord.applicant_role,
      applicantUserId: savedRecord.applicant_user_id,
      contactEmail: savedRecord.contact_email,
      contactPhone: savedRecord.contact_phone,
      alternativePhone: savedRecord.alternative_phone,
      preferredContactMethod: savedRecord.preferred_contact_method,
      area: savedRecord.area,
      address: savedRecord.address,
      nearbyLandmark: savedRecord.nearby_landmark,
      googleMapsUrl: savedRecord.google_maps_url,
      locationNotes: savedRecord.location_notes,
      category: savedRecord.category,
      yearEstablished: savedRecord.year_established,
      businessRegStatus: savedRecord.business_reg_status,
      businessRegNumber: savedRecord.business_reg_number,
      website: savedRecord.website,
      startingRate:
        savedRecord.starting_rate !== null && savedRecord.starting_rate !== undefined && Number(savedRecord.starting_rate) > 0
          ? Number(savedRecord.starting_rate)
          : null,
      totalRooms: Number(savedRecord.total_rooms),
      roomTypesOverview: savedRecord.room_types_overview,
      facilities: savedRecord.facilities || [],
      additionalServicesNotes: savedRecord.additional_services_notes,
      businessRegDoc: savedRecord.business_reg_doc,
      operatingPermitDoc: savedRecord.operating_permit_doc,
      fireSafetyDoc: savedRecord.fire_safety_doc,
      proofOfOwnershipDoc: savedRecord.proof_of_ownership_doc,
      description: savedRecord.description,
      status: savedRecord.status || 'pending',
      submittedAt: savedRecord.created_at,
      feedback: savedRecord.feedback || '',
    };

    // Trigger acknowledgement email (async, non-blocking)
    emailService
      .sendApplicationSubmittedEmail({
        applicationId: normalizedApp.id,
        toEmail: normalizedApp.contactEmail,
        recipientName: normalizedApp.ownerName,
        hotelName: normalizedApp.name,
        referenceNumber: normalizedApp.referenceNumber,
      })
      .catch((e) => console.warn('Email acknowledgment error:', e));

    return normalizedApp;
  },

  /**
   * Approve a hotel application exclusively via the atomic database RPC `approve_hotel_application`.
   * Blocked unless migration 20261204000004 (inventory-free approval) is applied.
   */
  async approveApplicationAsync(
    applicationId,
    adminFeedback = '',
    applicationContext = null,
    options = {}
  ) {
    if (!SAFE_APPROVAL_MIGRATION_004_APPLIED && options?.migration004Verified !== true) {
      throw new Error(
        'Hotel approval is blocked until migration 20261204000004_harden_admin_approval_and_audit_security.sql is applied to production.'
      );
    }
    if (!applicationId) throw new Error('Application ID is required.');
    if (!isSupabaseConfigured) {
      throw new Error('Supabase is not configured. Admin approval requires a live database connection.');
    }

    const { data, error } = await supabase.rpc('approve_hotel_application', {
      p_application_id: applicationId,
      p_admin_feedback: (adminFeedback || '').trim(),
    });

    if (error) {
      throw new Error(error.message || 'Failed to approve hotel application.');
    }
    if (data && data.success === false) {
      throw new Error(data.message || 'Application approval was rejected by the database.');
    }

    const recipientEmail = applicationContext?.contactEmail;
    const recipientName = applicationContext?.ownerName || 'Property Manager';
    const hotelName = applicationContext?.name || 'Your Hotel';
    let emailDispatched = false;
    let emailWarning = null;

    if (recipientEmail) {
      const baseOrigin =
        typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin
          : 'http://localhost:5173';
      try {
        const emailResult = await emailService.sendApplicationApprovedEmail({
          applicationId,
          toEmail: recipientEmail,
          recipientName,
          hotelName,
          signinUrl: `${baseOrigin}/signin`,
        });
        emailDispatched = Boolean(emailResult?.success);
        if (!emailDispatched && emailResult?.message) {
          emailWarning = emailResult.message;
        }
      } catch (e) {
        emailWarning = e?.message || 'Approval email could not be sent.';
      }
    }

    return {
      ...(data && typeof data === 'object' ? data : {}),
      success: true,
      status: data?.status || 'approved',
      emailDispatched,
      emailWarning,
    };
  },

  /**
   * Decline a hotel application exclusively via the database RPC `reject_hotel_application`.
   * Canonical declined status is 'declined'.
   */
  async rejectApplicationAsync(applicationId, reason = '', applicationContext = null) {
    if (!applicationId) throw new Error('Application ID is required.');
    if (!isSupabaseConfigured) {
      throw new Error('Supabase is not configured. Declining applications requires a live database connection.');
    }

    const trimmedReason =
      (reason || '').trim() || 'Application does not meet current verification requirements.';

    const { data, error } = await supabase.rpc('reject_hotel_application', {
      p_application_id: applicationId,
      p_reason: trimmedReason,
    });

    if (error) {
      throw new Error(error.message || 'Failed to decline hotel application.');
    }
    if (data && data.success === false) {
      throw new Error(data.message || 'Application decline was rejected by the database.');
    }

    const recipientEmail = applicationContext?.contactEmail;
    const recipientName = applicationContext?.ownerName || 'Property Applicant';
    const hotelName = applicationContext?.name || 'Your Hotel';
    let emailDispatched = false;
    let emailWarning = null;

    if (recipientEmail) {
      try {
        const emailResult = await emailService.sendApplicationRejectedEmail({
          applicationId,
          toEmail: recipientEmail,
          recipientName,
          hotelName,
          reason: trimmedReason,
        });
        emailDispatched = Boolean(emailResult?.success);
        if (!emailDispatched && emailResult?.message) {
          emailWarning = emailResult.message;
        }
      } catch (e) {
        emailWarning = e?.message || 'Decline notification email could not be sent.';
      }
    }

    return {
      ...(data && typeof data === 'object' ? data : {}),
      success: true,
      status: data?.status || 'declined',
      emailDispatched,
      emailWarning,
    };
  },

  /**
   * Legacy sync submission disabled — authenticated Supabase submission is mandatory.
   */
  submitApplication() {
    throw new Error('Authentication required. Use submitApplicationAsync() with a verified Supabase session.');
  },
};
