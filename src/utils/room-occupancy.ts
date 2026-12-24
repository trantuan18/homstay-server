type BookingInterval = {
  room_id: string;
  start_at: string;
  end_at: string;
};

export function roomOccupancyPercent(
  roomIds: ReadonlySet<string>,
  bookings: readonly BookingInterval[],
  from: number,
  endExclusive: number,
): number | null {
  const capacity = roomIds.size * (endExclusive - from);
  if (capacity <= 0) return null;

  const byRoom = new Map<string, { start: number; end: number }[]>();
  for (const booking of bookings) {
    if (!roomIds.has(booking.room_id)) continue;
    const start = Math.max(from, Date.parse(booking.start_at));
    const end = Math.min(endExclusive, Date.parse(booking.end_at));
    if (!(end > start)) continue;
    const intervals = byRoom.get(booking.room_id) ?? [];
    intervals.push({ start, end });
    byRoom.set(booking.room_id, intervals);
  }

  let bookedTime = 0;
  for (const intervals of byRoom.values()) {
    intervals.sort((a, b) => a.start - b.start);
    let coveredUntil = from;
    for (const { start, end } of intervals) {
      bookedTime += Math.max(0, end - Math.max(start, coveredUntil));
      coveredUntil = Math.max(coveredUntil, end);
    }
  }
  return Math.round((bookedTime / capacity) * 100);
}
