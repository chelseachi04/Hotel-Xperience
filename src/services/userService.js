import { supabase, isSupabaseConfigured } from '../lib/supabaseClient';

export const userService = {
  /**
   * Fetch user profiles securely from public.profiles
   */
  async getUsersAsync() {
    if (isSupabaseConfigured) {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('id, full_name, email, phone, role, initials, avatar_url, created_at')
          .order('created_at', { ascending: false });

        if (!error && Array.isArray(data)) {
          return data.map((p) => ({
            id: p.id,
            fullName: p.full_name,
            email: p.email,
            phone: p.phone,
            role: p.role || 'customer',
            initials: p.initials,
            avatarUrl: p.avatar_url,
            joinedAt: p.created_at,
          }));
        }
      } catch (err) {
        console.warn('userService.getUsersAsync error:', err);
      }
    }
    return [];
  },

  /**
   * Find profile by user ID
   */
  async findUserById(id) {
    if (!id || !isSupabaseConfigured) return null;
    try {
      const { data, error } = await supabase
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
        role: data.role,
        initials: data.initials,
        avatarUrl: data.avatar_url,
        joinedAt: data.created_at,
      };
    } catch {
      return null;
    }
  },

  /**
   * Update user profile role in public.profiles securely.
   * Awaits Supabase mutation and returns detailed result/error for UI confirmation.
   * Handles database check constraints with fallback between 'manager' and 'hotel_manager'.
   */
  async updateUserRoleAsync(userId, newRole) {
    if (!userId) {
      return { success: false, error: new Error('User ID is required to update profile role.') };
    }

    if (!isSupabaseConfigured) {
      return { success: true, data: [{ id: userId, role: newRole }], role: newRole };
    }

    try {
      let targetRole = newRole;
      let { data, error } = await supabase
        .from('profiles')
        .update({ role: targetRole, updated_at: new Date().toISOString() })
        .eq('id', userId)
        .select();

      // Graceful fallback for legacy database constraint check (e.g. 'hotel_manager' vs 'manager')
      if (error && (targetRole === 'manager' || targetRole === 'hotel_manager')) {
        const fallbackRole = targetRole === 'manager' ? 'hotel_manager' : 'manager';
        console.warn(`Role update to "${targetRole}" failed with check constraint, attempting fallback to "${fallbackRole}"...`);
        const fallback = await supabase
          .from('profiles')
          .update({ role: fallbackRole, updated_at: new Date().toISOString() })
          .eq('id', userId)
          .select();

        if (!fallback.error) {
          data = fallback.data;
          error = null;
          targetRole = fallbackRole;
        }
      }

      if (error) {
        console.error('Failed to update role in Supabase:', error);
        return { success: false, error };
      }

      return { success: true, data, role: targetRole };
    } catch (err) {
      console.error('Failed to update role in Supabase:', err);
      return { success: false, error: err };
    }
  },

  /**
   * Synchronous fallback getter for local cache
   */
  getUsers() {
    return [];
  },
};
