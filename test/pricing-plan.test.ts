import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PricingPlan } from "../src/services/pricing-plan.service.js";

const directory = mkdtempSync(join(tmpdir(), "homestay-plans-"));
process.env.PRICING_STORE_FILE = join(directory, "pricing-plans.json");
process.env.PRICING_STORE_BACKEND = "file";
const { pricingPlanService } = await import("../src/services/pricing-plan.service.js");
after(() => rmSync(directory, { recursive: true, force: true }));

describe("Pricing Plan Service - Price Calculations", () => {
  const plan: PricingPlan = {
    id: "test-standard-plan",
    name: "Bảng giá tiêu chuẩn test",
    hourly_first_hours: 2,
    hourly_first_price: 259000,
    hourly_next_price: 69000,
    combo_4h_price: 359000,
    combo_6h_price: 416000,
    combo_8h_price: 479000,
    overnight_check_in: "22:00",
    overnight_check_out: "09:00",
    overnight_weekday_price: 409000,
    overnight_weekend_price: 509000,
    daily_check_in: "14:00",
    daily_check_out: "11:00",
    daily_weekday_price: 609000,
    daily_weekend_price: 699000,
    standard_guest_count: 2,
    extra_guest_fee: 100000,
    holiday_surcharge: 100000,
    flexible_rate_percent: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  it("uses the longest matching custom combo and its own extra-hour price", async () => {
    const hourly_combos = [
      { hours: 2, start_time: "09:00", end_time: "18:00", price: 180000, next_hour_price: 40000 },
      { hours: 3, start_time: "09:00", end_time: "18:00", price: 230000, next_hour_price: 50000 },
    ];
    const saved = await pricingPlanService.create({ name: "Custom test", hourly_combos_enabled: true, hourly_combos });
    const reloaded = await pricingPlanService.getById(saved.id);
    assert.deepEqual(reloaded?.hourly_combos, hourly_combos);
    const quote = (start: string, end: string, enabled = true) =>
      pricingPlanService.calculatePrice({ ...plan, hourly_combos_enabled: enabled, hourly_combos: reloaded?.hourly_combos }, {
        startAt: new Date(`2026-10-15T${start}:00+07:00`),
        endAt: new Date(`2026-10-15T${end}:00+07:00`),
      }).total;
    assert.equal(quote("09:00", "12:00"), 230000);
    assert.equal(quote("09:00", "13:15"), 330000);
    assert.equal(quote("08:00", "12:00"), 397000);
    assert.equal(quote("09:00", "13:00", false), 397000);
  });

  it("supports intentional hourly slots across midnight without an overnight charge", () => {
    const result = pricingPlanService.calculatePrice({
      ...plan,
      hourly_combos: [{ hours: 2.5, start_time: "22:00", end_time: "03:00", price: 250000, next_hour_price: 45000 }],
    }, {
      startAt: new Date("2026-10-15T22:30:00+07:00"),
      endAt: new Date("2026-10-16T01:30:00+07:00"),
      guestCount: 3,
    });
    assert.equal(result.stay_type, "HOURLY");
    assert.equal(result.nights_count, 0);
    assert.equal(result.total, 395000);
  });

  it("removes the fallback rate without disabling configured combos", async () => {
    const saved = await pricingPlanService.create({
      name: "Combo only",
      hourly_combos: [{ hours: 2, start_time: "09:00", end_time: "18:00", price: 230000, next_hour_price: 50000 }],
    });
    await pricingPlanService.update(saved.id, { hourly_fallback_enabled: false });
    const reloaded = await pricingPlanService.getById(saved.id);
    assert.ok(reloaded);
    const startAt = new Date("2026-10-15T09:00:00+07:00");
    const short = { startAt, endAt: new Date("2026-10-15T10:00:00+07:00") };
    assert.equal(pricingPlanService.quotePrice(reloaded, short), null);
    assert.equal(pricingPlanService.quotePrice(reloaded, {
      startAt, endAt: new Date("2026-10-15T12:00:00+07:00"),
    })?.total, 280000);
    assert.equal(pricingPlanService.quotePrice({ ...reloaded, hourly_fallback_enabled: true }, short)?.total, 259000);
  });

  // Case 1: Giờ lẻ 2h (15h - 17h) = 259,000
  it("Scenario 1: Hourly 2h (15:00 - 17:00) = 259.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T15:00:00+07:00"),
      endAt: new Date("2026-10-15T17:00:00+07:00"),
    });
    assert.equal(res.subtotal, 259000);
    assert.equal(res.stay_type, "HOURLY");
  });

  // Case 2: Giờ lẻ 3h (15h - 18h) = 259k + 69k = 328,000
  it("Scenario 2: Hourly 3h (15:00 - 18:00) = 328.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T15:00:00+07:00"),
      endAt: new Date("2026-10-15T18:00:00+07:00"),
    });
    assert.equal(res.subtotal, 328000);
  });

  // Case 3: Combo 4h (15h - 19h) = 359,000
  it("Scenario 3: Combo 4h (15:00 - 19:00) = 359.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T15:00:00+07:00"),
      endAt: new Date("2026-10-15T19:00:00+07:00"),
    });
    assert.equal(res.subtotal, 359000);
  });

  // Case 4: Combo 6h (15h - 21h) = 416,000
  it("Scenario 4: Combo 6h (15:00 - 21:00) = 416.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T15:00:00+07:00"),
      endAt: new Date("2026-10-15T21:00:00+07:00"),
    });
    assert.equal(res.subtotal, 416000);
  });

  // Case 5: Combo 6h + 2h lẻ (13h - 21h, 8 tiếng) = 416k + 138k = 554,000
  it("Scenario 5: Combo 6h + 2h lẻ (13:00 - 21:00) = 554.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T13:00:00+07:00"),
      endAt: new Date("2026-10-15T21:00:00+07:00"),
    });
    assert.equal(res.subtotal, 554000);
  });

  // Case 6: Combo 10h - 15h (5h lẻ/combo) = 485,000
  it("Scenario 6: 10:00 - 15:00 (5h) = 485.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T10:00:00+07:00"),
      endAt: new Date("2026-10-15T15:00:00+07:00"),
    });
    assert.equal(res.subtotal, 485000);
  });

  // Case 7: Combo ban ngày (10h - 19h) = 479,000
  it("Scenario 7: Combo ban ngày 10:00 - 19:00 = 479.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T10:00:00+07:00"),
      endAt: new Date("2026-10-15T19:00:00+07:00"),
    });
    assert.equal(res.subtotal, 479000);
  });

  // Case 8: Combo ban ngày + 2h lẻ (10h - 21h) = 479k + 138k = 617,000
  it("Scenario 8: Combo 479k + 2h lẻ (10:00 - 21:00) = 617.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T10:00:00+07:00"),
      endAt: new Date("2026-10-15T21:00:00+07:00"),
    });
    assert.equal(res.subtotal, 617000);
  });

  // Case 9: Combo ban ngày + 2h lẻ (12h - 21h) = 479k + 138k = 617,000
  it("Scenario 9: Combo 479k + 2h lẻ (12:00 - 21:00) = 617.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T12:00:00+07:00"),
      endAt: new Date("2026-10-15T21:00:00+07:00"),
    });
    assert.equal(res.subtotal, 617000);
  });

  // Case 10: Combo ban ngày + 3h lẻ (14h - 22h) = 479k + 207k = 686,000
  it("Scenario 10: Combo 479k + 3h lẻ (14:00 - 22:00) = 686.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T14:00:00+07:00"),
      endAt: new Date("2026-10-15T22:00:00+07:00"),
    });
    assert.equal(res.subtotal, 686000);
  });

  // Case 11: Qua đêm ngày thường (22h - 09h, T5 sang T6) = 409,000
  it("Scenario 11: Overnight weekday 22:00 - 09:00 = 409.000₫", () => {
    // 2026-10-15 is Thursday
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T22:00:00+07:00"),
      endAt: new Date("2026-10-16T09:00:00+07:00"),
    });
    assert.equal(res.subtotal, 409000);
    assert.equal(res.stay_type, "OVERNIGHT");
  });

  // Case 12: Qua đêm cuối tuần (22h - 09h, T6 sang T7) = 509,000
  it("Scenario 12: Overnight weekend 22:00 - 09:00 (Friday night) = 509.000₫", () => {
    // 2026-10-16 is Friday
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-16T22:00:00+07:00"),
      endAt: new Date("2026-10-17T09:00:00+07:00"),
    });
    assert.equal(res.subtotal, 509000);
    assert.equal(res.stay_type, "OVERNIGHT");
  });

  // Case 13: Qua đêm + 3h lẻ (22h - 12h) = 409k + 207k = 616,000
  it("Scenario 13: Overnight + 3h lẻ (22:00 - 12:00) = 616.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T22:00:00+07:00"),
      endAt: new Date("2026-10-16T12:00:00+07:00"),
    });
    assert.equal(res.subtotal, 616000);
  });

  // Case 14: Qua đêm + combo 479k (22h - 18h) = 409k + 479k = 888,000
  it("Scenario 14: Overnight + combo 479k (22:00 - 18:00) = 888.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T22:00:00+07:00"),
      endAt: new Date("2026-10-16T18:00:00+07:00"),
    });
    assert.equal(res.subtotal, 888000);
  });

  // Case 15: Qua đêm + combo 479k + 2h lẻ (23h - 21h) = 409k + 479k + 138k = 1,026,000
  it("Scenario 15: Overnight + combo 479k + 2h lẻ (23:00 - 21:00) = 1.026.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T23:00:00+07:00"),
      endAt: new Date("2026-10-16T21:00:00+07:00"),
    });
    assert.equal(res.subtotal, 1026000);
  });

  // Case 16: Ngày thường (14h - 11h, T5 sang T6) = 609,000
  it("Scenario 16: Daily weekday (14:00 - 11:00) = 609.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T14:00:00+07:00"),
      endAt: new Date("2026-10-16T11:00:00+07:00"),
    });
    assert.equal(res.subtotal, 609000);
    assert.equal(res.stay_type, "DAILY");
  });

  // Case 17: Ngày cuối tuần (14h - 11h, T6 sang T7) = 699,000
  it("Scenario 17: Daily weekend (14:00 - 11:00 Friday night) = 699.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-16T14:00:00+07:00"),
      endAt: new Date("2026-10-17T11:00:00+07:00"),
    });
    assert.equal(res.subtotal, 699000);
  });

  // Case 18: Ngày thường + 2h sớm (12h - 11h) = 609k + 138k = 747,000
  it("Scenario 18: Daily + 2h early (12:00 - 11:00) = 747.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T12:00:00+07:00"),
      endAt: new Date("2026-10-16T11:00:00+07:00"),
    });
    assert.equal(res.subtotal, 747000);
  });

  // Case 19: Ngày thường + 4h muộn (14h - 15h) = 609k + 276k = 885,000
  it("Scenario 19: Daily + 4h late (14:00 - 15:00) = 885.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T14:00:00+07:00"),
      endAt: new Date("2026-10-16T15:00:00+07:00"),
    });
    assert.equal(res.subtotal, 885000);
  });

  // Case 20: Ngày thường + combo 479k (14h - 19h) = 609k + 479k = 1,088,000
  it("Scenario 20: Daily + combo 479k (14:00 - 19:00) = 1.088.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T14:00:00+07:00"),
      endAt: new Date("2026-10-16T19:00:00+07:00"),
    });
    assert.equal(res.subtotal, 1088000);
  });

  // Case 21: Ngày thường + combo 479k + 2h lẻ (14h - 21h) = 609k + 479k + 138k = 1,226,000
  it("Scenario 21: Daily + combo 479k + 2h lẻ (14:00 - 21:00) = 1.226.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T14:00:00+07:00"),
      endAt: new Date("2026-10-16T21:00:00+07:00"),
    });
    assert.equal(res.subtotal, 1226000);
  });

  // Case 22: Ngày thường + combo 479k + 3h lẻ (14h - 22h) = 609k + 479k + 207k = 1,295,000
  it("Scenario 22: Daily + combo 479k + 3h lẻ (14:00 - 22:00) = 1.295.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T14:00:00+07:00"),
      endAt: new Date("2026-10-16T22:00:00+07:00"),
    });
    assert.equal(res.subtotal, 1295000);
  });

  // Multi-day calculation
  it("Scenario 23: Multi-day 2 weekday nights = 2 * 609k = 1.218.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-13T14:00:00+07:00"),
      endAt: new Date("2026-10-15T11:00:00+07:00"),
    });
    assert.equal(res.subtotal, 1218000);
    assert.equal(res.stay_type, "MULTI_DAY");
    assert.equal(res.nights_count, 2);
  });

  // Extra guest surcharge
  it("Scenario 24: Extra guests fee (4 guests with standard 2) = +200.000₫", () => {
    const res = pricingPlanService.calculatePrice(plan, {
      startAt: new Date("2026-10-15T15:00:00+07:00"),
      endAt: new Date("2026-10-15T17:00:00+07:00"),
      guestCount: 4,
    });
    assert.equal(res.extra_guest_count, 2);
    assert.equal(res.extra_guest_fee, 200000);
    assert.equal(res.total, 259000 + 200000);
  });

  // Flexible rate percent
  it("Scenario 25: Flexible rate percent (+10% on 259k = +25.900₫)", () => {
    const flexPlan: PricingPlan = { ...plan, flexible_rate_percent: 10 };
    const res = pricingPlanService.calculatePrice(flexPlan, {
      startAt: new Date("2026-10-15T15:00:00+07:00"),
      endAt: new Date("2026-10-15T17:00:00+07:00"),
    });
    assert.equal(res.base_subtotal, 259000);
    assert.equal(res.flexible_rate_adjustment, 25900);
    assert.equal(res.subtotal, 284900);
    assert.equal(res.total, 284900);
  });
});

describe("Pricing scenarios from the weekday price table", () => {
  const examples = [
    ["16T14:00", "17T11:00", 609000],
    ...Array.from({ length: 7 }, (_, i) => [ "16T" + (15 + i) + ":00", "17T11:00", 609000] as const),
    ["16T12:00", "17T11:00", 747000],
    ["16T14:00", "17T15:00", 885000],
    ["16T14:00", "17T19:00", 1088000],
    ["16T14:00", "17T21:00", 1226000],
    ["16T14:00", "17T22:00", 1295000],
    ["16T10:00", "16T15:00", 485000],
    ["16T12:00", "16T21:00", 617000],
    ["16T15:00", "16T21:00", 416000],
    ["16T13:00", "16T21:00", 554000],
    ["16T22:00", "17T12:00", 616000],
    ["16T22:00", "17T18:00", 888000],
    ["16T23:00", "17T21:00", 1026000],
    ["16T18:00", "18T21:00", 1835000],
    ["16T22:00", "18T22:00", 1704000],
  ] as const;

  for (const [start, end, total] of examples) {
    it(start + " to " + end + " = " + total, () => {
      const plan = {
        hourly_first_hours: 2, hourly_first_price: 259000, hourly_next_price: 69000,
        combo_4h_price: 359000, combo_6h_price: 416000, combo_8h_price: 479000,
        overnight_check_in: "22:00", overnight_check_out: "09:00", overnight_weekday_price: 409000,
        overnight_weekend_price: 509000, daily_check_in: "14:00", daily_check_out: "11:00",
        daily_weekday_price: 609000, daily_weekend_price: 699000, standard_guest_count: 2,
        extra_guest_fee: 100000, holiday_surcharge: 0, name: "Test", id: "test",
        created_at: "", updated_at: "",
      };
      const result = pricingPlanService.calculatePrice(plan, {
        // 16 and 17 October 2024 were weekdays. Pass absolute instants as the API does.
        startAt: new Date("2024-10-" + start + ":00+07:00"),
        endAt: new Date("2024-10-" + end + ":00+07:00"),
      });
      assert.equal(result.total, total);
    });
  }
});

describe("Pricing Plan Service - Store & CRUD", async () => {
  it("lists existing plans and contains default plan", async () => {
    const plans = await pricingPlanService.list();
    assert.ok(Array.isArray(plans));
    assert.ok(plans.length >= 1);
    const defaultPlan = await pricingPlanService.getDefaultPlan();
    assert.ok(defaultPlan !== null);
    assert.equal(defaultPlan?.is_default, true);
  });

  it("creates, updates, retrieves, and removes a plan", async () => {
    const created = await pricingPlanService.create({
      name: "Temporary Test Plan",
      hourly_first_hours: 2,
      hourly_first_price: 200000,
      hourly_next_price: 50000,
    });

    assert.ok(created.id);
    assert.equal(created.name, "Temporary Test Plan");
    assert.equal(created.hourly_first_price, 200000);

    const retrieved = await pricingPlanService.getById(created.id);
    assert.equal(retrieved?.id, created.id);

    const updated = await pricingPlanService.update(created.id, {
      name: "Updated Test Plan",
      hourly_first_price: 220000,
    });
    assert.equal(updated?.name, "Updated Test Plan");
    assert.equal(updated?.hourly_first_price, 220000);

    // Property plan mapping
    await pricingPlanService.setPropertyPlan("test-prop-id-123", created.id);
    assert.equal((await pricingPlanService.getPropertyPlans(["test-prop-id-123"])).get("test-prop-id-123")?.planId, created.id);
    assert.equal((await pricingPlanService.getPropertyPlan("test-prop-id-123"))?.id, created.id);

    // Remove
    const removed = await pricingPlanService.remove(created.id);
    assert.equal(removed, true);
    assert.equal(await pricingPlanService.getById(created.id), null);
    // Property mapping is cleaned up automatically
    assert.equal((await pricingPlanService.getPropertyPlans(["test-prop-id-123"])).get("test-prop-id-123")?.planId, null);
  });
});
