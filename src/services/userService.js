import { supabase, isSupabaseConfigured } from '../lib/supabaseClient.js';

export const VALID_USER_ROLES = ['customer', 'hotel_manager', 'admin'];
export const VALID_ACCOUNT_LIFECYCLE_ACTIONS = [
  'suspend',
  'deactivate',
  'reactivate',
  'delete_permanent',
];

/**
 * Safety gate: must remain `false` until Edge Function `admin-manage-user`
 * and `proposed_final_security_and_lifecycle.sql` are deployed and verified.
 */
export const ACCOUNT_LIFECYCLE_EDGE_FN_DEPLOYED = false;

export function normalizeCanonicalRole(role) {
  if (role === 'manager' || role === 'hotel_manager') return 'hotel_manager';
  if (role === 'admin') return 'admin';
  if (role === 'customer') return 'customer';
  return role || 'customer';
}

/**
 * Factory for user governance operations so unit tests can verify RPC payloads
 * and error propagation without touching live Supabase.
 */
export function createUserService({
  client = supabase,
  configured = isSupabaseConfigured,
} = {}) {
  return {
    /**
     * Fetch all user profiles from public.profiles joined with multi-hotel assignments
     * from public.hotel_managers + public.hotels. Throws visibly on DB/RLS failure.
     */
    async getUsersAsync() {
      if (!configured) {
        throw new Error('Supabase is not configured.');
      }

      const [profilesRes, managersRes] = await Promise.all([
        client
          .from('profiles')
          .select('id, full_name, email, phone, role, initials, avatar_url, created_at')
          .order('created_at', { ascending: false }),
        client
          .from('hotel_managers')
          .select(`
            id,
            hotel_id,
            user_id,
            is_primary,
            created_at,
            hotels:hotel_id (
              id,
              slug,
              name,
              is_published,
              is_delisted,
              is_deleted
            )
          `)
          .order('is_primary', { ascending: false })
          .order('created_at', { ascending: true }),
      ]);

      if (profilesRes.error) {
        throw new Error(profilesRes.error.message || 'Failed to load user profiles.');
      }
      if (managersRes.error) {
        throw new Error(managersRes.error.message || 'Failed to load manager hotel assignments.');
      }

      const assignmentsByUser = new Map();
      (managersRes.data || []).forEach((row) => {
        if (!row?.user_id || !row?.hotel_id) return;
        const list = assignmentsByUser.get(row.user_id) || [];
        list.push({
          id: row.id,
          hotelId: row.hotel_id,
          slug: row.hotels?.slug || '',
          name: row.hotels?.name || 'Unnamed Property',
          isPrimary: Boolean(row.is_primary),
          isPublished: row.hotels?.is_published !== false,
          isDelisted: Boolean(row.hotels?.is_delisted),
          isDeleted: Boolean(row.hotels?.is_deleted),
          createdAt: row.created_at,
        });
        assignmentsByUser.set(row.user_id, list);
      });

      return (profilesRes.data || []).map((p) => {
        const assignedHotels = assignmentsByUser.get(p.id) || [];
        const primaryHotel = assignedHotels.find((h) => h.isPrimary) || assignedHotels[0] || null;
        return {
          id: p.id,
          fullName: p.full_name || p.email?.split('@')[0] || 'User',
          email: p.email || '',
          phone: p.phone || '',
          role: normalizeCanonicalRole(p.role),
          initials: p.initials || '',
          avatarUrl: p.avatar_url || null,
          joinedAt: p.created_at,
          assignedHotels,
          primaryHotel,
        };
      });
    },

    /**
     * Find profile by user ID.
     */
    async findUserById(id) {
      if (!id || !configured) return null;
      const { data, error } = await client
        .from('profiles')
        .select('id, full_name, email, phone, role, initials, avatar_url, created_at')
        .eq('id', id)
        .maybeSingle();

      if (error || !data) return null;
      return {
        id: data.id,
        fullName: data.full_name,
        email: data.email,
        phone: data.phone,
        role: normalizeCanonicalRole(data.role),
        initials: data.initials,
        avatarUrl: data.avatar_url,
        joinedAt: data.created_at,
      };
    },

    /**
     * Update user profile role atomically via audited `admin_update_user_role` RPC.
     * Verified signature: public.admin_update_user_role(p_user_id UUID, p_new_role TEXT).
     */
    async updateUserRoleAsync(userId, newRole) {
      if (!userId) {
        return { success: false, error: new Error('User ID is required to update profile role.') };
      }

      const canonicalRole = normalizeCanonicalRole(newRole);
      if (!VALID_USER_ROLES.includes(canonicalRole)) {
        return {
          success: false,
          error: new Error(`Invalid role "${newRole}". Expected one of: ${VALID_USER_ROLES.join(', ')}.`),
        };
      }

      if (!configured) {
        return { success: false, error: new Error('Supabase is not configured.') };
      }

      const { data, error } = await client.rpc('admin_update_user_role', {
        p_user_id: userId,
        p_new_role: canonicalRole,
      });

      if (error) {
        return { success: false, error };
      }
      if (data && data.success === false) {
        return {
          success: false,
          error: new Error(data.message || data.error || 'Role update was rejected by the database.'),
        };
      }

      return {
        success: true,
        data,
        role: data?.newRole || canonicalRole,
        changed: Boolean(data?.changed),
      };
    },

    /**
     * Assign a user as manager of a hotel atomically via `admin_assign_hotel_manager` RPC.
     * Verified signature: public.admin_assign_hotel_manager(p_hotel_id UUID, p_user_id UUID, p_is_primary BOOLEAN DEFAULT false).
     */
    async assignManagerHotelAsync(userId, hotelId, { isPrimary = false } = {}) {
      if (!userId || !hotelId) {
        throw new Error('Both user ID and hotel ID are required.');
      }
      if (!configured) {
        throw new Error('Supabase is not configured.');
      }

      const { data, error } = await client.rpc('admin_assign_hotel_manager', {
        p_hotel_id: hotelId,
        p_user_id: userId,
        p_is_primary: Boolean(isPrimary),
      });

      if (error) {
        throw new Error(error.message || 'Failed to assign hotel to manager.');
      }
      if (data && data.success === false) {
        throw new Error(data.message || data.error || 'Failed to assign hotel to manager.');
      }

      return {
        success: true,
        hotelId: data?.hotelId || hotelId,
        userId: data?.userId || userId,
        isPrimary: Boolean(data?.isPrimary),
        alreadyAssigned: Boolean(data?.alreadyAssigned),
        rolePromoted: Boolean(data?.rolePromoted),
      };
    },

    /**
     * Make an existing assigned hotel the single primary property atomically via
     * `admin_set_primary_hotel_manager` RPC.
     * Verified signature: public.admin_set_primary_hotel_manager(p_hotel_id UUID, p_user_id UUID).
     */
    async setPrimaryManagerHotelAsync(userId, hotelId) {
      if (!userId || !hotelId) {
        throw new Error('Both user ID and hotel ID are required.');
      }
      if (!configured) {
        throw new Error('Supabase is not configured.');
      }

      const { data, error } = await client.rpc('admin_set_primary_hotel_manager', {
        p_hotel_id: hotelId,
        p_user_id: userId,
      });

      if (error) {
        throw new Error(error.message || 'Failed to set primary property.');
      }
      if (data && data.success === false) {
        throw new Error(data.message || data.error || 'Failed to set primary property.');
      }

      return {
        success: true,
        hotelId: data?.hotelId || hotelId,
        userId: data?.userId || userId,
        changed: Boolean(data?.changed),
      };
    },

    /**
     * Remove a hotel assignment atomically via `admin_remove_hotel_manager` RPC.
     * Preserves the user's profile and auth account; promotes remaining assignment if primary.
     * Verified signature: public.admin_remove_hotel_manager(p_hotel_id UUID, p_user_id UUID).
     */
    async removeManagerHotelAsync(userId, hotelId) {
      if (!userId || !hotelId) {
        throw new Error('Both user ID and hotel ID are required.');
      }
      if (!configured) {
        throw new Error('Supabase is not configured.');
      }

      const { data, error } = await client.rpc('admin_remove_hotel_manager', {
        p_hotel_id: hotelId,
        p_user_id: userId,
      });

      if (error) {
        throw new Error(error.message || 'Failed to remove hotel assignment.');
      }
      if (data && data.success === false) {
        throw new Error(data.message || data.error || 'Failed to remove hotel assignment.');
      }

      return {
        success: true,
        removed: Boolean(data?.removed),
        hotelId: data?.hotelId || hotelId,
        userId: data?.userId || userId,
        wasPrimary: Boolean(data?.wasPrimary),
        replacementPrimaryHotelId: data?.replacementPrimaryHotelId || null,
        remainingHotelsCount: Number(data?.remainingHotelsCount ?? 0),
      };
    },

    /**
     * Execute user account lifecycle action (suspend | deactivate | reactivate | delete_permanent)
     * strictly via deployed Edge Function `admin-manage-user`.
     * Blocked until Edge Function & security migration are deployed and verified.
     */
    async manageUserLifecycleAsync(
      { targetUserId, action, reason = '', confirmEmail = '' },
      options = {}
    ) {
      if (!ACCOUNT_LIFECYCLE_EDGE_FN_DEPLOYED && options?.edgeFnVerified !== true) {
        throw new Error(
          'Account lifecycle actions (suspend, deactivate, reactivate, permanent delete) are disabled until Edge Function "admin-manage-user" and the final security migration are deployed and verified.'
        );
      }

      const cleanAction = String(action || '').trim();
      if (!targetUserId || !VALID_ACCOUNT_LIFECYCLE_ACTIONS.includes(cleanAction)) {
        throw new Error('Valid targetUserId and lifecycle action are required.');
      }
      if (cleanAction === 'delete_permanent' && !String(confirmEmail || '').trim()) {
        throw new Error('Explicit confirmation email is required for permanent deletion.');
      }
      if (!configured) {
        throw new Error('Supabase is not configured.');
      }

      const { data, error } = await client.functions.invoke('admin-manage-user', {
        body: {
          targetUserId,
          action: cleanAction,
          reason: String(reason || '').trim(),
          confirmEmail: String(confirmEmail || '').trim(),
        },
      });

      if (error) {
        throw new Error(error.message || 'Account lifecycle Edge Function call failed.');
      }
      if (!data || data.success !== true) {
        throw new Error(data?.error || 'Account lifecycle action failed.');
      }

      return data;
    },

    getUsers() {
      return [];
    },
  };
}

export const userService = createUserService();
