import {
  sampleHotels,
  getStoredHotels,
  getStoredHotelBySlug,
  publishNewHotel,
  setHotelDelisted,
  deleteHotel,
  restoreHotel,
  saveHotelOverrides,
  syncHotelRooms,
  getHotelOverrides,
  getCustomHotels,
  saveCustomHotel,
} from '../data/hotels.js';
import { supabase, isSupabaseConfigured } from '../lib/supabaseClient.js';

/**
 * Maps PostgreSQL hotel, room_categories, and rooms records
 * into the rich object format expected by Lodgekeys UI components.
 */
export function mapHotelRecord(h, categories = [], rooms = []) {
  if (!h) return null;

  const bookablePhysicalRooms = (rooms || []).filter(
    (r) =>
      r.is_active !== false &&
      r.operational_status !== 'maintenance' &&
      r.operational_status !== 'out_of_order'
  );

  const mappedRooms = (categories || [])
    .filter((cat) => cat.is_active !== false)
    .map((cat) => {
      const catRooms = bookablePhysicalRooms.filter((r) => r.category_id === cat.id);
      const parsedMaxGuests = Number(cat.max_guests);
      return {
        id: cat.id,
        uuid: cat.id,
        slug: cat.slug,
        name: cat.name,
        bed: cat.bed_configuration || 'King bed',
        capacity: cat.capacity || 'Up to 2 guests',
        maxGuests: Number.isFinite(parsedMaxGuests) && parsedMaxGuests > 0 ? parsedMaxGuests : null,
        size: cat.room_size || '36 m²',
        view: cat.view_description || 'Courtyard View',
        features: cat.features || `${cat.bed_configuration} · ${cat.capacity}`,
        price: `₦${Number(cat.base_rate_nightly || 0).toLocaleString('en-NG')}`,
        priceNumeric: Number(cat.base_rate_nightly || 0),
        image: cat.image_url || '/images/room-deluxe.jpg',
        description: cat.description || '',
        physicalRoomsCount: catRooms.length,
      };
    });

  const bookableCategoryRates = mappedRooms
    .map((r) => Number(r.priceNumeric))
    .filter((n) => Number.isFinite(n) && n > 0);
  const lowestCategoryRate =
    bookableCategoryRates.length > 0 ? Math.min(...bookableCategoryRates) : null;
  const parsedStartingRate =
    h.starting_rate !== null && h.starting_rate !== undefined && Number(h.starting_rate) > 0
      ? Number(h.starting_rate)
      : lowestCategoryRate;
  const parsedRating =
    h.rating !== null && h.rating !== undefined && Number(h.rating) > 0
      ? Number(h.rating)
      : null;
  const roomsAvailable = bookablePhysicalRooms.length;
  const hasBookableInventory = mappedRooms.length > 0 && roomsAvailable > 0;

  return {
    id: h.id,
    uuid: h.id,
    slug: h.slug,
    name: h.name,
    subTag: h.sub_tag || `${(h.category || 'Hotel').toUpperCase()} · ${(h.area || 'ABRAKA').toUpperCase()}`,
    badge: h.badge || (hasBookableInventory ? 'Verified Stay' : 'Coming Soon'),
    location: h.location || (h.area ? `${h.area} · Abraka` : 'Abraka'),
    area: h.area || '',
    address: h.address || '',
    category: h.category || 'Hotel',
    rating: parsedRating,
    reviewsCount: Number(h.reviews_count) || 0,
    tagline: h.tagline || (h.description ? h.description.slice(0, 80) : ''),
    description: h.description || '',
    image: h.image_url || '/images/hotel-1.jpg',
    heroImage: h.hero_image_url || h.image_url || '/images/hero-resort.jpg',
    secondaryGallery: h.secondary_gallery && h.secondary_gallery.main
      ? h.secondary_gallery
      : {
          main: h.hero_image_url || h.image_url || '/images/hero-resort.jpg',
          top: '/images/room-deluxe.jpg',
          bottom: '/images/resort-lounge.jpg',
        },
    aboutHeadline: h.about_headline || 'A curated stay in Abraka',
    aboutOverview: h.about_overview || h.description || '',
    amenities: Array.isArray(h.amenities) ? h.amenities : [],
    price:
      parsedStartingRate !== null
        ? `₦${parsedStartingRate.toLocaleString('en-NG')}`
        : 'Rate on request',
    priceNumeric: parsedStartingRate,
    priceLabel: parsedStartingRate !== null ? 'Rate from' : 'Pricing',
    roomsAvailable: roomsAvailable,
    checkIn: h.check_in_time || '2:00 PM',
    checkOut: h.check_out_time || '11:00 AM',
    extras: Array.isArray(h.extras) ? h.extras : [],
    policies: {
      checkIn: h.check_in_time || '2:00 PM',
      checkOut: h.check_out_time || '11:00 AM',
      arrivalPolicy: h.arrival_policy || 'Government-issued ID required upon check-in.',
      cancellationPolicy: h.cancellation_policy || 'Free cancellation up to 48 hours prior to arrival.',
    },
    rooms: mappedRooms,
    hasBookableInventory,
    inventorySource: 'supabase',
    galleryImages: Array.isArray(h.gallery_images) ? h.gallery_images : [],
    isDelisted: Boolean(h.is_delisted),
    isDeleted: Boolean(h.is_deleted),
  };
}

/**
 * Strictly maps a Supabase `public.hotels` row for Administrator management.
 * Never fabricates ratings, starting rates, reviews, descriptions, or fallback catalog data.
 */
export function mapAdminHotelRecord(h) {
  if (!h) return null;

  const categories = (Array.isArray(h.room_categories) ? h.room_categories : []).map((c) => {
    const parsedMaxGuests = Number(c.max_guests);
    const parsedRate = Number(c.base_rate_nightly);
    return {
      id: c.id,
      hotelId: c.hotel_id || h.id,
      slug: c.slug,
      name: c.name,
      bedConfiguration: c.bed_configuration || '',
      capacity: c.capacity || '',
      maxGuests: Number.isFinite(parsedMaxGuests) && parsedMaxGuests > 0 ? parsedMaxGuests : null,
      roomSize: c.room_size || '',
      viewDescription: c.view_description || '',
      features: c.features || '',
      baseRateNightly: Number.isFinite(parsedRate) && parsedRate > 0 ? parsedRate : null,
      imageUrl: c.image_url || null,
      description: c.description || '',
      isActive: c.is_active !== false,
    };
  });

  const physicalRooms = (Array.isArray(h.rooms) ? h.rooms : [])
    .map((r) => ({
      id: r.id,
      hotelId: r.hotel_id || h.id,
      categoryId: r.category_id,
      roomNumber: r.room_number,
      floor: r.floor ?? 1,
      operationalStatus: r.operational_status || 'available',
      isActive: r.is_active !== false,
      lastCleanedAt: r.last_cleaned_at || null,
    }))
    .sort((a, b) => String(a.roomNumber || '').localeCompare(String(b.roomNumber || ''), undefined, { numeric: true }));

  const activePhysicalRooms = physicalRooms.filter(
    (r) => r.isActive && r.operationalStatus !== 'maintenance' && r.operationalStatus !== 'out_of_order'
  );

  const managers = (Array.isArray(h.hotel_managers) ? h.hotel_managers : []).map((m) => ({
    userId: m.user_id,
    isPrimary: Boolean(m.is_primary),
    fullName: m.profiles?.full_name || m.profiles?.email || 'Manager',
    email: m.profiles?.email || '',
  }));

  const parsedRating = h.rating !== null && h.rating !== undefined && Number(h.rating) > 0 ? Number(h.rating) : null;
  const parsedRate =
    h.starting_rate !== null && h.starting_rate !== undefined && Number(h.starting_rate) > 0
      ? Number(h.starting_rate)
      : null;

  return {
    id: h.id,
    slug: h.slug,
    name: h.name,
    subTag: h.sub_tag || null,
    badge: h.badge || null,
    location: h.location || null,
    area: h.area || '',
    address: h.address || '',
    category: h.category || '',
    rating: parsedRating,
    reviewsCount: Number(h.reviews_count) || 0,
    tagline: h.tagline || null,
    description: h.description || null,
    image: h.image_url || null,
    heroImage: h.hero_image_url || null,
    amenities: Array.isArray(h.amenities) ? h.amenities : [],
    startingRate: parsedRate,
    priceNumeric: parsedRate,
    contactEmail: h.contact_email || null,
    contactPhone: h.contact_phone || null,
    isPublished: Boolean(h.is_published),
    isDelisted: Boolean(h.is_delisted),
    isDeleted: Boolean(h.is_deleted),
    createdAt: h.created_at,
    updatedAt: h.updated_at,
    roomCategories: categories,
    physicalRooms,
    managers,
    roomsAvailable: activePhysicalRooms.length,
    totalRoomsCount: physicalRooms.length,
    activeCategoriesCount: categories.filter((c) => c.isActive).length,
    totalCategoriesCount: categories.length,
  };
}

export const hotelService = {
  // Synchronous getters (fallback to memory/localStorage)
  getHotels(options = {}) {
    return getStoredHotels(options);
  },

  getHotelBySlug(slug, options = {}) {
    return getStoredHotelBySlug(slug, options);
  },

  /**
   * Asynchronously fetches published hotels directly from Supabase public.hotels
   */
  async getHotelsAsync(options = {}) {
    if (!isSupabaseConfigured) {
      return getStoredHotels(options);
    }

    try {
      let query = supabase
        .from('hotels')
        .select(`
          *,
          room_categories (
            id,
            slug,
            name,
            bed_configuration,
            capacity,
            max_guests,
            room_size,
            view_description,
            features,
            base_rate_nightly,
            image_url,
            description,
            is_active
          ),
          rooms (
            id,
            category_id,
            operational_status,
            is_active
          )
        `)
        .eq('is_deleted', false);

      if (!options.includeDelisted) {
        query = query.eq('is_published', true).eq('is_delisted', false);
      }

      const { data, error } = await query.order('created_at', { ascending: false });

      if (error) {
        console.warn('Supabase getHotels query warning:', error.message);
        return [];
      }

      if (Array.isArray(data)) {
        return data.map((h) => {
          const activeCategories = (h.room_categories || []).filter((c) => c.is_active);
          const activeRooms = (h.rooms || []).filter((r) => r.is_active);
          return mapHotelRecord(h, activeCategories, activeRooms);
        });
      }

      return [];
    } catch (err) {
      console.warn('Error fetching hotels from Supabase:', err);
      return [];
    }
  },

  /**
   * Asynchronously fetches a single hotel by slug directly from Supabase,
   * including room categories and available physical room counts.
   */
  async getHotelBySlugAsync(slug, options = {}) {
    if (!slug) return null;
    const cleanSlug = slug.trim().toLowerCase();

    if (!isSupabaseConfigured) {
      return getStoredHotelBySlug(cleanSlug, options);
    }

    try {
      let query = supabase
        .from('hotels')
        .select(`
          *,
          room_categories (
            id,
            slug,
            name,
            bed_configuration,
            capacity,
            max_guests,
            room_size,
            view_description,
            features,
            base_rate_nightly,
            image_url,
            description,
            is_active
          ),
          rooms (
            id,
            category_id,
            room_number,
            operational_status,
            is_active
          )
        `)
        .eq('slug', cleanSlug);

      if (!options.includeDeleted) {
        query = query.eq('is_deleted', false);
      }

      const { data, error } = await query.maybeSingle();

      if (error) {
        console.warn(`Supabase getHotelBySlug for "${cleanSlug}" warning:`, error.message);
        return null;
      }

      if (data) {
        const activeCategories = (data.room_categories || []).filter((c) => c.is_active);
        const activeRooms = (data.rooms || []).filter((r) => r.is_active);
        return mapHotelRecord(data, activeCategories, activeRooms);
      }

      return null;
    } catch (err) {
      console.warn(`Error fetching hotel "${cleanSlug}" from Supabase:`, err);
      return null;
    }
  },

  /**
   * Updates hotel policies, contacts, and amenities in public.hotels
   */
  async updateHotelSettings(slug, settings) {
    if (!slug) throw new Error('Hotel slug is required.');

    // Save to local overrides for instant reactivity
    saveHotelOverrides(slug, settings);

    if (isSupabaseConfigured) {
      try {
        const payload = {
          updated_at: new Date().toISOString(),
        };

        if (settings.checkInTime) payload.check_in_time = settings.checkInTime;
        if (settings.checkOutTime) payload.check_out_time = settings.checkOutTime;
        if (settings.contactPhone) payload.contact_phone = settings.contactPhone;
        if (settings.contactEmail) payload.contact_email = settings.contactEmail;
        if (settings.website) payload.website = settings.website;
        if (settings.arrivalPolicy) payload.arrival_policy = settings.arrivalPolicy;
        if (settings.cancellationPolicy) payload.cancellation_policy = settings.cancellationPolicy;

        if (Array.isArray(settings.amenitiesList)) {
          payload.amenities = settings.amenitiesList.filter((a) => a.enabled).map((a) => a.id);
        }

        const { error } = await supabase
          .from('hotels')
          .update(payload)
          .eq('slug', slug.toLowerCase());

        if (error) throw error;
      } catch (err) {
        console.warn('Could not sync hotel settings to Supabase:', err.message);
      }
    }

    return settings;
  },

  /**
   * Authoritatively fetches ALL properties in `public.hotels` for Admin governance,
   * including unpublished drafts, delisted properties, and soft-deleted/archived records.
   * Never falls back to sampleHotels or localStorage.
   */
  async getAdminHotelsAsync() {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase is not configured.');
    }

    const { data, error } = await supabase
      .from('hotels')
      .select(`
        *,
        room_categories (
          id,
          hotel_id,
          slug,
          name,
          bed_configuration,
          capacity,
          max_guests,
          room_size,
          view_description,
          features,
          base_rate_nightly,
          image_url,
          description,
          is_active
        ),
        rooms (
          id,
          hotel_id,
          category_id,
          room_number,
          floor,
          operational_status,
          is_active,
          last_cleaned_at
        ),
        hotel_managers (
          user_id,
          is_primary,
          profiles:user_id (
            id,
            full_name,
            email
          )
        )
      `)
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(error.message || 'Failed to load hotels from database.');
    }

    return (Array.isArray(data) ? data : []).map(mapAdminHotelRecord);
  },

  /**
   * Publish or unpublish a property in `public.hotels`.
   */
  async setPublishedAsync(hotelId, isPublished) {
    if (!hotelId) throw new Error('Hotel ID is required.');
    if (!isSupabaseConfigured) throw new Error('Supabase is not configured.');

    const nextPublished = Boolean(isPublished);
    const updates = {
      is_published: nextPublished,
      updated_at: new Date().toISOString(),
    };
    if (nextPublished) {
      updates.is_delisted = false;
    }

    const { data, error } = await supabase
      .from('hotels')
      .update(updates)
      .eq('id', hotelId)
      .select('id, is_published, is_delisted, is_deleted')
      .maybeSingle();

    if (error || !data) {
      throw new Error(error?.message || 'Unable to update property publication state.');
    }
    return data;
  },

  /**
   * Delist or re-list a property in `public.hotels` by ID.
   */
  async setAdminDelistedAsync(hotelId, isDelisted) {
    if (!hotelId) throw new Error('Hotel ID is required.');
    if (!isSupabaseConfigured) throw new Error('Supabase is not configured.');

    const { data, error } = await supabase
      .from('hotels')
      .update({
        is_delisted: Boolean(isDelisted),
        updated_at: new Date().toISOString(),
      })
      .eq('id', hotelId)
      .select('id, is_published, is_delisted, is_deleted')
      .maybeSingle();

    if (error || !data) {
      throw new Error(error?.message || 'Unable to update property delisted state.');
    }
    return data;
  },

  /**
   * Soft-delete (archive) a property in `public.hotels`.
   */
  async softDeleteHotelAsync(hotelId) {
    if (!hotelId) throw new Error('Hotel ID is required.');
    if (!isSupabaseConfigured) throw new Error('Supabase is not configured.');

    const { data, error } = await supabase
      .from('hotels')
      .update({
        is_deleted: true,
        is_published: false,
        is_delisted: true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', hotelId)
      .select('id, is_published, is_delisted, is_deleted')
      .maybeSingle();

    if (error || !data) {
      throw new Error(error?.message || 'Unable to archive property.');
    }
    return data;
  },

  /**
   * Explicitly restore an archived (`is_deleted = true`) property in `public.hotels`.
   * Preserves unpublished state (`is_published`) until the admin/manager publishes it intentionally.
   */
  async restoreHotelAsync(hotelId) {
    if (!hotelId) throw new Error('Hotel ID is required.');
    if (!isSupabaseConfigured) throw new Error('Supabase is not configured.');

    const { data, error } = await supabase
      .from('hotels')
      .update({
        is_deleted: false,
        is_delisted: false,
        updated_at: new Date().toISOString(),
      })
      .eq('id', hotelId)
      .select('id, is_published, is_delisted, is_deleted')
      .maybeSingle();

    if (error || !data) {
      throw new Error(error?.message || 'Unable to restore archived property.');
    }
    return data;
  },

  /**
   * Create or update a genuine room category in `public.room_categories` for a hotel.
   * Never creates fake defaults or writes to localStorage.
   */
  async saveAdminRoomCategoryAsync(hotelId, categoryData) {
    if (!hotelId) throw new Error('Hotel ID is required.');
    if (!isSupabaseConfigured) throw new Error('Supabase is not configured.');

    const name = String(categoryData?.name || '').trim();
    if (!name) throw new Error('Room category name is required.');

    const baseRate = Number(categoryData?.baseRateNightly);
    if (!Number.isFinite(baseRate) || baseRate <= 0) {
      throw new Error('Base nightly rate must be greater than zero.');
    }

    const maxGuests = Number(categoryData?.maxGuests || 2);
    const cleanSlug =
      String(categoryData?.slug || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '') ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

    const payload = {
      hotel_id: hotelId,
      slug: cleanSlug,
      name,
      bed_configuration: categoryData?.bedConfiguration?.trim() || null,
      capacity: categoryData?.capacity?.trim() || `Up to ${maxGuests} guests`,
      max_guests: maxGuests,
      room_size: categoryData?.roomSize?.trim() || null,
      view_description: categoryData?.viewDescription?.trim() || null,
      features: categoryData?.features?.trim() || null,
      base_rate_nightly: baseRate,
      description: categoryData?.description?.trim() || null,
      is_active: categoryData?.isActive !== false,
      updated_at: new Date().toISOString(),
    };

    if (categoryData?.id) {
      const { data, error } = await supabase
        .from('room_categories')
        .update(payload)
        .eq('id', categoryData.id)
        .eq('hotel_id', hotelId)
        .select('*')
        .single();
      if (error) throw new Error(error.message || 'Failed to update room category.');
      return data;
    }

    const { data, error } = await supabase
      .from('room_categories')
      .insert({
        ...payload,
        total_units: 0,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message || 'Failed to create room category.');
    return data;
  },

  /**
   * Reconciles physical `public.rooms` for a category strictly via `sync_category_rooms` RPC.
   */
  async syncAdminCategoryRoomsAsync(hotelId, categoryId, desiredCount, roomPrefix = 'RM-') {
    if (!hotelId || !categoryId) {
      throw new Error('Hotel ID and category ID are required to sync rooms.');
    }
    if (!isSupabaseConfigured) {
      throw new Error('Supabase is not configured.');
    }

    const targetCount = Math.max(0, Math.min(200, Number(desiredCount)));
    if (!Number.isFinite(targetCount)) {
      throw new Error('Desired room count must be a valid number.');
    }

    const { data, error } = await supabase.rpc('sync_category_rooms', {
      p_hotel_id: hotelId,
      p_category_id: categoryId,
      p_desired_count: targetCount,
      p_room_prefix: String(roomPrefix || 'RM-').trim() || 'RM-',
    });

    if (error) {
      throw new Error(error.message || 'Failed to synchronize physical room inventory.');
    }
    return data;
  },

  /**
   * Updates operational status of an individual physical room in `public.rooms`.
   */
  async updateAdminRoomStatusAsync(roomId, operationalStatus) {
    if (!roomId) throw new Error('Room ID is required.');
    if (!isSupabaseConfigured) throw new Error('Supabase is not configured.');

    const validStatuses = ['available', 'occupied', 'reserved', 'maintenance', 'out_of_order'];
    if (!validStatuses.includes(operationalStatus)) {
      throw new Error(`Unsupported operational status "${operationalStatus}".`);
    }

    const { data, error } = await supabase
      .from('rooms')
      .update({
        operational_status: operationalStatus,
        is_active: operationalStatus !== 'maintenance' && operationalStatus !== 'out_of_order',
        updated_at: new Date().toISOString(),
      })
      .eq('id', roomId)
      .select('id, room_number, operational_status, is_active')
      .single();

    if (error) {
      throw new Error(error.message || 'Failed to update room status.');
    }
    return data;
  },

  /**
   * Persists delist/re-list state to Supabase (legacy slug signature, now surfaces DB errors).
   */
  async setDelistedAsync(slug, isDelisted) {
    if (!isSupabaseConfigured) {
      setHotelDelisted(slug, isDelisted);
      return;
    }
    const { error } = await supabase
      .from('hotels')
      .update({ is_delisted: Boolean(isDelisted), updated_at: new Date().toISOString() })
      .eq('slug', String(slug || '').toLowerCase());

    if (error) {
      throw new Error(error.message || 'Could not update delist status on Supabase.');
    }
    setHotelDelisted(slug, isDelisted);
  },

  getCustomHotels() {
    return getCustomHotels();
  },

  saveCustomHotel(hotelData) {
    return saveCustomHotel(hotelData);
  },

  publishHotel(applicationData) {
    return publishNewHotel(applicationData);
  },

  getOverrides(slug) {
    return getHotelOverrides(slug);
  },

  updateOverrides(slug, overrides) {
    return saveHotelOverrides(slug, overrides);
  },

  syncRooms(slug, rooms) {
    return syncHotelRooms(slug, rooms);
  },

  setDelisted(slug, isDelisted) {
    return setHotelDelisted(slug, isDelisted);
  },

  deleteProperty(slug) {
    return deleteHotel(slug);
  },

  restoreProperty(slug) {
    return restoreHotel(slug);
  },

  /**
   * Deprecated legacy client-side provisioning. Replaced by `applicationService.approveApplicationAsync`,
   * which executes `approve_hotel_application` RPC without generating fake categories or rooms.
   */
  async approveApplicationAsync() {
    throw new Error('hotelService.approveApplicationAsync is deprecated. Use applicationService.approveApplicationAsync instead.');
  },

  getRawCatalog() {
    return sampleHotels;
  },
};

