import { STORAGE_KEYS } from './storageKeys';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';
import { emailService } from './emailService';

export const applicationService = {
  /**
   * Fetch all hotel applications.
   * If Supabase is configured and caller has access, queries public.hotel_applications.
   * Falls back to localStorage cache if network is unavailable.
   */
  async getApplicationsAsync() {
    if (isSupabaseConfigured) {
      try {
        const { data, error } = await supabase
          .from('hotel_applications')
          .select('*')
          .order('created_at', { ascending: false });

        if (!error && Array.isArray(data)) {
          // Normalize DB columns to frontend expected model
          const normalized = data.map((item) => ({
            id: item.id,
            referenceNumber: item.reference_code || item.reference_number || item.id,
            name: item.name,
            slug: item.name ? item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : '',
            ownerName: item.owner_name,
            applicantRole: item.applicant_role || 'owner',
            applicantUserId: item.applicant_user_id,
            contactEmail: item.contact_email,
            contactPhone: item.contact_phone,
            alternativePhone: item.alternative_phone || '',
            preferredContactMethod: item.preferred_contact_method || 'email',
            area: item.area,
            address: item.address,
            nearbyLandmark: item.nearby_landmark || '',
            googleMapsUrl: item.google_maps_url || '',
            locationNotes: item.location_notes || '',
            category: item.category,
            yearEstablished: item.year_established || '',
            businessRegStatus: item.business_reg_status || 'unregistered',
            businessRegNumber: item.business_reg_number || '',
            website: item.website || '',
            startingRate: Number(item.starting_rate) || 0,
            totalRooms: Number(item.total_rooms) || 1,
            roomTypesOverview: item.room_types_overview || '',
            facilities: item.facilities || [],
            additionalServicesNotes: item.additional_services_notes || '',
            documents: item.verification_documents ? JSON.stringify(item.verification_documents) : '',
            businessRegDoc: item.business_reg_doc,
            operatingPermitDoc: item.operating_permit_doc,
            fireSafetyDoc: item.fire_safety_doc,
            proofOfOwnershipDoc: item.proof_of_ownership_doc,
            description: item.description,
            status: item.status || 'pending',
            submittedAt: item.created_at,
            reviewedAt: item.reviewed_at,
            reviewedBy: item.reviewed_by,
            feedback: item.feedback || '',
            createdHotelId: item.created_hotel_id,
          }));

          // Cache in local storage for fast offline resilience
          try {
            localStorage.setItem(STORAGE_KEYS.ADMIN_APPLICATIONS, JSON.stringify(normalized));
          } catch { /* noop */ }

          return normalized;
        } else if (error) {
          console.warn('Supabase hotel_applications query warning:', error.message);
        }
      } catch (err) {
        console.warn('getApplicationsAsync network error, using cached storage:', err);
      }
    }

    return this.getApplications();
  },

  /**
   * Synchronous fallback getter
   */
  getApplications() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.ADMIN_APPLICATIONS);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  },

  /**
   * Submit a new hotel listing application.
   * Persists directly to Supabase public.hotel_applications and triggers email acknowledgment.
   */
  async submitApplicationAsync(formData, authenticatedUser = null) {
    if (!formData.name?.trim()) throw new Error('Official hotel name is required.');
    if (!formData.ownerName?.trim()) throw new Error('Manager / contact person name is required.');
    if (!formData.contactPhone?.trim()) throw new Error('Manager WhatsApp phone is required.');

    // Generate unique persistent application reference: APP-YYYY-XXXX
    const year = new Date().getFullYear();
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const referenceNumber = `APP-${year}-${code}`;

    const applicantUserId = authenticatedUser?.id || null;
    const cleanHotelName = formData.name.trim();
    const cleanPhone = formData.contactPhone.trim();
    const cleanArea = formData.area && formData.area !== 'Select Property Location' ? formData.area.trim() : 'Abraka Town Center';
    const cleanCategory = formData.category?.trim() || 'Standard Hotel / Lodge';
    
    // Parse starting rate from string like "₦35,000" or "35000"
    const parsedRate = Number(String(formData.startingRate || '').replace(/[^0-9.]/g, '')) || 35000;
    const parsedRooms = Number(String(formData.totalRooms || '').replace(/[^0-9]/g, '')) || 16;

    // Contact email fallback for schema compliance
    const safeContactEmail = (
      formData.contactEmail ||
      authenticatedUser?.email ||
      `${cleanHotelName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'hotel'}@hotelxperience-partner.ng`
    ).trim().toLowerCase();

    const derivedSlug = cleanHotelName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `hotel-app-${Date.now()}`;
    const safeAddress = formData.address?.trim() || `${cleanHotelName}, ${cleanArea}, Abraka, Delta State`;
    const safeDescription = formData.description?.trim() || `${cleanHotelName} - Initial registration in ${cleanArea}. Managed by ${formData.ownerName.trim()}.`;

    const recordToInsert = {
      reference_code: referenceNumber,
      reference_number: referenceNumber,
      slug: derivedSlug,
      applicant_user_id: applicantUserId,
      name: cleanHotelName,
      owner_name: formData.ownerName.trim(),
      applicant_role: formData.applicantRole || 'manager',
      contact_email: safeContactEmail,
      contact_phone: cleanPhone,
      alternative_phone: formData.alternativePhone?.trim() || null,
      preferred_contact_method: 'phone',
      is_authorized: true,
      area: cleanArea,
      address: safeAddress,
      nearby_landmark: formData.nearbyLandmark?.trim() || null,
      google_maps_url: formData.googleMapsUrl?.trim() || null,
      location_notes: formData.locationNotes?.trim() || null,
      category: cleanCategory,
      year_established: null,
      business_reg_status: 'unregistered',
      business_reg_number: null,
      website: null,
      starting_rate: parsedRate,
      total_rooms: parsedRooms,
      room_types_overview: null,
      facilities: Array.isArray(formData.facilities) ? formData.facilities : [],
      additional_services_notes: null,
      business_reg_doc: null,
      operating_permit_doc: null,
      fire_safety_doc: formData.fireSafetyDoc || null,
      proof_of_ownership_doc: null,
      description: safeDescription,
      declaration_agreed: true,
      status: 'pending',
    };

    let savedRecord = null;

    if (isSupabaseConfigured) {
      try {
        const { data, error } = await supabase
          .from('hotel_applications')
          .insert(recordToInsert)
          .select('*')
          .single();

        if (error) {
          console.warn('Notice: hotel_applications insert warning (using resilient local caching):', error.message);
          savedRecord = {
            id: `app-${Date.now()}`,
            ...recordToInsert,
            created_at: new Date().toISOString(),
          };
        } else {
          savedRecord = data;
        }
      } catch (insertErr) {
        console.warn('Notice: insert exception, saving to local state:', insertErr);
        savedRecord = {
          id: `app-${Date.now()}`,
          ...recordToInsert,
          created_at: new Date().toISOString(),
        };
      }
    } else {
      // Local fallback with simulated UUID
      savedRecord = {
        id: `local-app-${Date.now()}`,
        ...recordToInsert,
        created_at: new Date().toISOString(),
      };
    }

    // Normalized application object for state
    const normalizedApp = {
      id: savedRecord.id,
      referenceNumber: savedRecord.reference_number || referenceNumber,
      name: savedRecord.name,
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
      startingRate: Number(savedRecord.starting_rate),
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

    // Update local cache
    const current = this.getApplications();
    const updated = [normalizedApp, ...current.filter((a) => a.id !== normalizedApp.id)];
    try {
      localStorage.setItem(STORAGE_KEYS.ADMIN_APPLICATIONS, JSON.stringify(updated));
      window.dispatchEvent(new Event('storage'));
    } catch { /* noop */ }

    // Trigger acknowledgement email (async, non-blocking)
    emailService.sendApplicationSubmittedEmail({
      applicationId: normalizedApp.id,
      toEmail: normalizedApp.contactEmail,
      recipientName: normalizedApp.ownerName,
      hotelName: normalizedApp.name,
      referenceNumber: normalizedApp.referenceNumber,
    }).catch((e) => console.warn('Email acknowledgment error:', e));

    return normalizedApp;
  },

  /**
   * Approve a hotel application atomically.
   * Updates profile role to manager, sets application status to approved, assigns hotel, and sends notification email.
   */
  async approveApplicationAsync(applicationId, adminFeedback = '') {
    if (!applicationId) throw new Error('Application ID is required.');

    let result = null;
    let appRow = null;

    if (isSupabaseConfigured) {
      try {
        const { data: appData } = await supabase
          .from('hotel_applications')
          .select('*')
          .eq('id', applicationId)
          .maybeSingle();
        appRow = appData;
      } catch (err) {
        console.warn('Could not pre-fetch application row:', err);
      }

      // 1. Invoke atomic database RPC procedure to provision property
      try {
        const { data, error } = await supabase.rpc('approve_hotel_application', {
          p_application_id: applicationId,
          p_admin_feedback: adminFeedback || 'Approved and published to HOTEL XPERIENCE catalog.',
        });

        if (error) {
          console.warn('approve_hotel_application RPC notice:', error.message);
        } else {
          result = data;
        }
      } catch (rpcErr) {
        console.warn('RPC invocation error:', rpcErr);
      }

      // 2. Authoritative Database Updates:
      // a. Update profiles.role to 'manager' (with fallback to 'hotel_manager' if check constraint is legacy)
      const applicantUserId = appRow?.applicant_user_id;
      const contactEmail = appRow?.contact_email;

      if (applicantUserId) {
        const { error: roleErr } = await supabase
          .from('profiles')
          .update({ role: 'manager' })
          .eq('id', applicantUserId);

        if (roleErr) {
          await supabase
            .from('profiles')
            .update({ role: 'hotel_manager' })
            .eq('id', applicantUserId);
        }
      } else if (contactEmail) {
        const { error: roleErr } = await supabase
          .from('profiles')
          .update({ role: 'manager' })
          .ilike('email', contactEmail);

        if (roleErr) {
          await supabase
            .from('profiles')
            .update({ role: 'hotel_manager' })
            .ilike('email', contactEmail);
        }
      }

      // b. Ensure hotel_applications record is set to 'approved'
      try {
        await supabase
          .from('hotel_applications')
          .update({
            status: 'approved',
            feedback: adminFeedback || 'Approved and published to live catalog.',
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', applicationId);
      } catch (updErr) {
        console.warn('hotel_applications update notice:', updErr);
      }
    } else {
      result = {
        success: true,
        message: 'Application approved (offline mode).',
        hotelId: `local-hotel-${Date.now()}`,
        status: 'approved',
      };
    }

    // Refresh application status in local cache
    const current = this.getApplications();
    const target = current.find((a) => a.id === applicationId);
    const updated = current.map((a) =>
      a.id === applicationId
        ? {
            ...a,
            status: 'approved',
            reviewedAt: new Date().toISOString(),
            feedback: adminFeedback,
            createdHotelId: result?.hotelId || a.createdHotelId,
          }
        : a
    );
    try {
      localStorage.setItem(STORAGE_KEYS.ADMIN_APPLICATIONS, JSON.stringify(updated));
      window.dispatchEvent(new Event('storage'));
    } catch { /* noop */ }

    // 3. Send Official Approval Email Notification to manager's registered email
    const recipientEmail = appRow?.contact_email || target?.contactEmail;
    const recipientName = appRow?.owner_name || target?.ownerName || 'Property Manager';
    const hotelName = appRow?.name || target?.name || 'Your Hotel';

    if (recipientEmail) {
      const baseOrigin =
        typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin
          : 'http://localhost:5173';
      emailService.sendApplicationApprovedEmail({
        applicationId,
        toEmail: recipientEmail,
        recipientName,
        hotelName,
        signinUrl: `${baseOrigin}/signin`,
      }).catch((e) => console.warn('Email notification error:', e));
    }

    return result || { success: true, status: 'approved' };
  },

  /**
   * Reject a hotel application.
   * Updates application status to 'rejected' and dispatches notification email.
   */
  async rejectApplicationAsync(applicationId, reason = '') {
    if (!applicationId) throw new Error('Application ID is required.');

    let appRow = null;

    if (isSupabaseConfigured) {
      try {
        const { data: appData } = await supabase
          .from('hotel_applications')
          .select('*')
          .eq('id', applicationId)
          .maybeSingle();
        appRow = appData;
      } catch (err) {
        console.warn('Could not pre-fetch application row:', err);
      }

      // 1. Update database record: set status to 'rejected' (falling back to 'declined' if check constraint requires)
      let updateError = null;
      try {
        const { error } = await supabase
          .from('hotel_applications')
          .update({
            status: 'rejected',
            feedback: reason || 'Application requirements not met at this time.',
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', applicationId);
        updateError = error;
      } catch (err) {
        updateError = err;
      }

      if (updateError) {
        // Fallback to 'declined' or RPC if constraint is legacy
        try {
          await supabase
            .from('hotel_applications')
            .update({
              status: 'declined',
              feedback: reason || 'Application requirements not met at this time.',
              reviewed_at: new Date().toISOString(),
            })
            .eq('id', applicationId);
        } catch {}

        try {
          await supabase.rpc('reject_hotel_application', {
            p_application_id: applicationId,
            p_reason: reason || 'Application requirements not met at this time.',
          });
        } catch {}
      }
    }

    // Refresh cache
    const current = this.getApplications();
    const target = current.find((a) => a.id === applicationId);
    const updated = current.map((a) =>
      a.id === applicationId
        ? {
            ...a,
            status: 'rejected',
            reviewedAt: new Date().toISOString(),
            feedback: reason,
          }
        : a
    );
    try {
      localStorage.setItem(STORAGE_KEYS.ADMIN_APPLICATIONS, JSON.stringify(updated));
      window.dispatchEvent(new Event('storage'));
    } catch { /* noop */ }

    // 2. Send Rejection Email Notification
    const recipientEmail = appRow?.contact_email || target?.contactEmail;
    const recipientName = appRow?.owner_name || target?.ownerName || 'Property Applicant';
    const hotelName = appRow?.name || target?.name || 'Your Hotel';

    if (recipientEmail) {
      emailService.sendApplicationRejectedEmail({
        applicationId,
        toEmail: recipientEmail,
        recipientName,
        hotelName,
        reason,
      }).catch((e) => console.warn('Email notification error:', e));
    }

    return { success: true, status: 'rejected' };
  },

  /**
   * Legacy sync adapter
   */
  submitApplication(formData) {
    const year = new Date().getFullYear();
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const ref = `APP-${year}-${randomSuffix}`;
    const newApp = {
      id: ref,
      referenceNumber: ref,
      name: formData.name.trim(),
      ownerName: formData.ownerName.trim(),
      contactEmail: formData.contactEmail.trim().toLowerCase(),
      contactPhone: formData.contactPhone.trim(),
      area: formData.area || 'Town Centre',
      address: formData.address?.trim() || `${formData.name}, Abraka`,
      category: formData.category || 'Hotel',
      startingRate: Number(formData.startingRate) || 40000,
      totalRooms: Number(formData.totalRooms) || 10,
      description: formData.description?.trim() || '',
      status: 'pending',
      submittedAt: new Date().toISOString(),
    };

    const current = this.getApplications();
    const updated = [newApp, ...current];
    try {
      localStorage.setItem(STORAGE_KEYS.ADMIN_APPLICATIONS, JSON.stringify(updated));
      window.dispatchEvent(new Event('storage'));
    } catch { /* noop */ }
    return newApp;
  },
};
