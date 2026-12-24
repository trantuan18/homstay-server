import assert from "node:assert/strict";
import { test } from "node:test";
import { roomOccupancyPercent } from "../src/utils/room-occupancy.js";

const date = (hour: number) => new Date(Date.UTC(2026, 11, 24, hour));
const from = date(0).getTime();
const to = date(24).getTime();
const booking = (room_id: string, start: number, end: number) => ({
  room_id,
  start_at: date(start).toISOString(),
  end_at: date(end).toISOString(),
});

test("clips bookings to the period and counts overlapping bookings once per active room", () => {
  const rooms = new Set(["a", "b"]);
  const bookings = [
    booking("a", 8, 12),
    booking("a", -4, 10),
    booking("a", 2, 4),
    booking("b", 12, 26),
    booking("b", 24, 30),
    booking("closed-room", 0, 24),
  ];

  assert.equal(roomOccupancyPercent(rooms, bookings, from, to), 50);
});

test("distinguishes zero bookings from zero active room capacity", () => {
  assert.equal(roomOccupancyPercent(new Set(["a"]), [], from, to), 0);
  assert.equal(roomOccupancyPercent(new Set(), [], from, to), null);
});
