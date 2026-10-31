import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cleaningStatusService } from "../src/services/cleaning-status.service.js";

describe("Cleaning Status Service", () => {
  const testBookingId = "test-booking-cleaning-" + Date.now();

  it("defaults to UNCLEANED for unknown bookings", () => {
    const status = cleaningStatusService.get(testBookingId);
    assert.equal(status, "UNCLEANED");
  });

  it("toggles status to CLEANED and back to UNCLEANED", async () => {
    await cleaningStatusService.set(testBookingId, "CLEANED");
    assert.equal(cleaningStatusService.get(testBookingId), "CLEANED");

    await cleaningStatusService.set(testBookingId, "UNCLEANED");
    assert.equal(cleaningStatusService.get(testBookingId), "UNCLEANED");
  });

  it("returns all statuses dictionary", async () => {
    await cleaningStatusService.set(testBookingId, "CLEANED");
    const all = cleaningStatusService.getAll();
    assert.ok(typeof all === "object");
    assert.equal(all[testBookingId], "CLEANED");
  });
});
