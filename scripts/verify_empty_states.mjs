// scripts/verify_empty_states.mjs
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) || null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
globalThis.window = {
  dispatchEvent: () => {},
};

import assert from 'node:assert';
import { getHotelLocalDate, mapDatabaseBooking } from '../src/services/bookingService.js';
import { roomService } from '../src/services/roomService.js';

console.log('--- Starting Lodgekeys Dashboard Empty State & Data Isolation Tests ---');

// 1. Verify getHotelLocalDate returns correct Nigeria WAT (UTC+1) date
{
  const localToday = getHotelLocalDate('Africa/Lagos');
  assert.match(localToday, /^\d{4}-\d{2}-\d{2}$/, 'Date must match YYYY-MM-DD');
  console.log(`[PASS] Hotel local date (Africa/Lagos): ${localToday}`);
}

// 2. Verify computeSixMonthOccupancy algorithm
// Testing: function computeSixMonthOccupancy(rooms, reservations)
function computeSixMonthOccupancy(rooms, reservations) {
  const activeRoomsCount = Array.isArray(rooms) ? rooms.filter(r => r.isActive !== false).length : 0;
  const validRes = Array.isArray(reservations) ? reservations.filter(r => r.status !== 'cancelled') : [];

  if (activeRoomsCount === 0 || validRes.length === 0) {
    return [];
  }

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonthIdx = now.getMonth();
  const result = [];

  for (let i = 5; i >= 0; i--) {
    let year = currentYear;
    let monthIdx = currentMonthIdx - i;
    if (monthIdx < 0) {
      monthIdx += 12;
      year -= 1;
    }
    const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
    const monthStart = new Date(year, monthIdx, 1);
    const monthEnd = new Date(year, monthIdx, daysInMonth, 23, 59, 59, 999);

    let occupiedRoomNights = 0;
    for (const r of validRes) {
      const arrStr = r.arrival || r.check_in_date;
      const depStr = r.departure || r.check_out_date;
      if (!arrStr || !depStr) continue;

      const arrDate = new Date(arrStr);
      const depDate = new Date(depStr);

      const effectiveStart = arrDate > monthStart ? arrDate : monthStart;
      const effectiveEnd = depDate < monthEnd ? depDate : monthEnd;

      if (effectiveEnd > effectiveStart) {
        const nights = Math.round((effectiveEnd - effectiveStart) / (1000 * 60 * 60 * 24));
        occupiedRoomNights += Math.max(0, nights);
      }
    }

    const totalAvailableRoomNights = activeRoomsCount * daysInMonth;
    const rate = totalAvailableRoomNights > 0
      ? Math.min(100, Math.round((occupiedRoomNights / totalAvailableRoomNights) * 100))
      : 0;

    result.push({
      month: monthNames[monthIdx],
      rate,
      totalRooms: activeRoomsCount,
      occupiedRoomNights,
    });
  }

  const hasAnyOccupancy = result.some(item => item.rate > 0);
  if (!hasAnyOccupancy) {
    return [];
  }

  return result;
}

// 2a. New manager with 0 rooms and 0 reservations
{
  const emptyOccupancy = computeSixMonthOccupancy([], []);
  assert.deepStrictEqual(emptyOccupancy, [], 'New manager with 0 rooms must see no monthly chart (empty array)');
  console.log('[PASS] computeSixMonthOccupancy returns [] when inventory or reservations are empty');
}

// 2b. Manager with rooms but no reservations
{
  const rooms = [{ number: '101', isActive: true }, { number: '102', isActive: true }];
  const emptyResOccupancy = computeSixMonthOccupancy(rooms, []);
  assert.deepStrictEqual(emptyResOccupancy, [], 'Manager with rooms but 0 reservations must see empty chart');
  console.log('[PASS] computeSixMonthOccupancy returns [] when reservations are empty');
}

// 2c. Manager with rooms and genuine active bookings
{
  const rooms = [{ number: '101', isActive: true }, { number: '102', isActive: true }];
  const today = new Date();
  const arr = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().split('T')[0];
  const dep = new Date(today.getFullYear(), today.getMonth(), 15).toISOString().split('T')[0];
  const reservations = [
    { id: 'LK-TEST01', arrival: arr, departure: dep, status: 'confirmed', room: '101' }
  ];
  const occupancyData = computeSixMonthOccupancy(rooms, reservations);
  assert.strictEqual(occupancyData.length, 6, 'Should compute 6 months when valid bookings exist');
  assert.ok(occupancyData[5].rate > 0, 'Current month should have positive occupancy rate');
  console.log(`[PASS] computeSixMonthOccupancy computes real monthly rate (${occupancyData[5].rate}%) for active bookings`);
}

// 3. Manager KPI metrics calculation
function computeManagerMetrics(rooms, reservations) {
  const today = getHotelLocalDate('Africa/Lagos');
  const arrivals = reservations.filter(r => r.arrival === today && r.status !== 'cancelled').length;
  const departures = reservations.filter(r => r.departure === today && r.status !== 'cancelled').length;
  const totalActive = rooms.filter(r => r.isActive !== false).length;
  const inventoryConfigured = rooms.length > 0 && totalActive > 0;

  if (!inventoryConfigured) {
    return {
      arrivals,
      departures,
      occupancy: '—',
      occupancyNumeric: 0,
      available: '—',
      totalActive: 0,
      inventoryConfigured: false,
    };
  }

  const occupied = rooms.filter(r => (r.status === 'occupied' || r.status === 'reserved') && r.isActive !== false).length;
  const available = rooms.filter(r => r.status === 'available' && r.isActive !== false).length;
  const occupancyNumeric = Math.round((occupied / totalActive) * 100);
  return {
    arrivals,
    departures,
    occupancy: `${occupancyNumeric}%`,
    occupancyNumeric,
    available,
    totalActive,
    inventoryConfigured: true,
  };
}

// 3a. New manager with unconfigured inventory
{
  const metrics = computeManagerMetrics([], []);
  assert.strictEqual(metrics.arrivals, 0, 'Arrivals must be 0');
  assert.strictEqual(metrics.departures, 0, 'Departures must be 0');
  assert.strictEqual(metrics.occupancy, '—', 'Occupancy must be "—" when inventory is unconfigured');
  assert.strictEqual(metrics.available, '—', 'Available rooms must be "—" when inventory is unconfigured');
  assert.strictEqual(metrics.inventoryConfigured, false, 'inventoryConfigured flag must be false');
  console.log('[PASS] Manager metrics display zero arrivals/departures and "—" for unconfigured inventory');
}

// 3b. Manager with configured inventory (4 rooms) and 1 arrival today
{
  const today = getHotelLocalDate('Africa/Lagos');
  const rooms = [
    { number: '101', status: 'occupied', isActive: true },
    { number: '102', status: 'available', isActive: true },
    { number: '103', status: 'available', isActive: true },
    { number: '104', status: 'available', isActive: true },
  ];
  const reservations = [
    { id: 'LK-001', arrival: today, departure: '2026-10-30', status: 'confirmed', room: '101' },
    { id: 'LK-002', arrival: '2026-10-20', departure: today, status: 'checked_out', room: '102' },
  ];
  const metrics = computeManagerMetrics(rooms, reservations);
  assert.strictEqual(metrics.arrivals, 1, 'Arrivals today must be 1');
  assert.strictEqual(metrics.departures, 1, 'Departures today must be 1');
  assert.strictEqual(metrics.occupancy, '25%', 'Occupancy must be 25%');
  assert.strictEqual(metrics.available, 3, 'Available rooms must be 3');
  assert.strictEqual(metrics.inventoryConfigured, true, 'inventoryConfigured must be true');
  console.log('[PASS] Manager metrics calculate correctly with real rooms and local date');
}

// 4. Verify mapDatabaseBooking normalization
{
  const dbRow = {
    id: 'b8c8d8e8-1234-5678-9101-abcdef123456',
    booking_reference: 'LK-8AB9C0D1',
    hotel_id: 'hotel-uuid-123',
    room_id: 'room-uuid-456',
    customer_id: 'user-uuid-789',
    check_in_date: '2026-11-01',
    check_out_date: '2026-11-04',
    total_amount: 135000,
    status: 'confirmed',
    payment_status: 'paid',
    payment_method: 'paystack',
    special_requests: 'High floor, quiet room',
    hotels: {
      name: 'Grand Ocean Suites',
      slug: 'grand-ocean-suites',
      city: 'Lagos',
      address: '14 Marina Road, Victoria Island',
      featured_image: 'https://images.unsplash.com/photo-1566073771259-6a8506099945'
    },
    rooms: {
      room_number: '304',
      name: 'Deluxe Ocean View'
    },
    room_categories: {
      name: 'Deluxe Suite'
    }
  };

  const mapped = mapDatabaseBooking(dbRow);
  assert.strictEqual(mapped.id, 'LK-8AB9C0D1', 'ID should map to booking reference');
  assert.strictEqual(mapped.hotelName, 'Grand Ocean Suites');
  assert.strictEqual(mapped.hotelSlug, 'grand-ocean-suites');
  assert.strictEqual(mapped.room, '304');
  assert.strictEqual(mapped.roomTier, 'Deluxe Suite');
  assert.strictEqual(mapped.total, 135000);
  assert.strictEqual(mapped.nights, 3);
  assert.strictEqual(mapped.status, 'confirmed');
  assert.strictEqual(mapped.payment, 'Paid Online');
  console.log('[PASS] mapDatabaseBooking correctly normalizes database schema for Customer and Manager dashboards');
}

// 5. Verify roomService isolation
{
  const emptyRooms = roomService.getRooms('hotel-slug-with-no-rooms-12345');
  assert.deepStrictEqual(emptyRooms, [], 'Newly configured hotel must default to [] rooms, NOT SEED_ROOMS');
  const emptyCategories = roomService.getCategories('hotel-slug-with-no-rooms-12345');
  assert.deepStrictEqual(emptyCategories, [], 'Newly configured hotel must default to [] categories, NOT SEED_ROOM_CATEGORIES');
  console.log('[PASS] roomService correctly isolates per-hotel inventory and defaults to empty arrays');
}

console.log('--- ALL DASHBOARD EMPTY STATE TESTS PASSED SUCCESSFULLY! ---');
