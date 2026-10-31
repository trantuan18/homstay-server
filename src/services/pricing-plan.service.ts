import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { supabaseAdmin } from "../lib/supabase.js";

export interface PricingPlan {
  id: string;
  name: string;
  description?: string;
  is_default?: boolean;

  // Giờ lẻ & combo lẻ
  hourly_first_hours: number; // e.g. 2
  hourly_first_price: number; // e.g. 259000
  hourly_next_price: number; // e.g. 69000
  combo_4h_price: number; // e.g. 359000
  combo_6h_price: number; // e.g. 416000 (hoặc 399000)
  combo_8h_price: number; // e.g. 479000 (combo 10h-19h)

  // Giá qua đêm (22h - 9h)
  overnight_check_in: string; // "22:00"
  overnight_check_out: string; // "09:00"
  overnight_weekday_price: number; // 409000
  overnight_weekend_price: number; // 509000

  // Combo ngày đêm (14h - 11h)
  daily_check_in: string; // "14:00"
  daily_check_out: string; // "11:00"
  daily_weekday_price: number; // 609000
  daily_weekend_price: number; // 699000

  // Phụ thu & số người
  standard_guest_count: number; // 2
  extra_guest_fee: number; // 100000 / người / phòng / đêm
  holiday_surcharge: number; // 100000 / phòng / đêm

  // Giá linh hoạt (% tăng hoặc giảm: ví dụ +10 hoặc -15)
  flexible_rate_percent?: number;

  created_at: string;
  updated_at: string;
}

interface PricingStore {
  plans: PricingPlan[];
  property_mappings: Record<string, string>; // property_id -> pricing_plan_id
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.resolve(__dirname, "../../data/pricing-plans.json");

const defaultInitialPlan: PricingPlan = {
  id: "default-plan-standard",
  name: "Bảng giá tiêu chuẩn",
  description: "Bảng giá tiêu chuẩn áp dụng cho giờ lẻ, qua đêm, ngày đêm và phụ thu khách thêm",
  is_default: true,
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

function readStore(): PricingStore {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const content = fs.readFileSync(DATA_FILE, "utf-8");
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed.plans) && parsed.plans.length > 0) {
        return parsed;
      }
    }
  } catch (err) {
    console.error("Error reading pricing plans store:", err);
  }

  const initialStore: PricingStore = {
    plans: [defaultInitialPlan],
    property_mappings: {},
  };
  writeStore(initialStore);
  return initialStore;
}

function writeStore(store: PricingStore): void {
  try {
    const dir = path.dirname(DATA_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), "utf-8");

    // Also persist store snapshot to Supabase database (audit_logs)
    void (async () => {
      try {
        await supabaseAdmin.from("audit_logs").insert({
          action: "PRICING_STORE_SYNC",
          entity_type: "PRICING_STORE",
          entity_id: "global",
          new_value: store,
        });
      } catch (err) {
        console.error("Failed to backup pricing plans to database:", err);
      }
    })();
  } catch (err) {
    console.error("Error writing pricing plans store:", err);
  }
}

export const pricingPlanService = {
  list(): PricingPlan[] {
    const store = readStore();
    return store.plans;
  },

  getById(id: string): PricingPlan | null {
    const store = readStore();
    return store.plans.find((p) => p.id === id) || null;
  },

  getDefault(): PricingPlan | null {
    const store = readStore();
    return store.plans.find((p) => p.is_default) || store.plans[0] || null;
  },

  getDefaultPlan(): PricingPlan | null {
    return this.getDefault();
  },

  create(payload: Partial<PricingPlan>): PricingPlan {
    const store = readStore();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    if (payload.is_default) {
      store.plans.forEach((p) => {
        p.is_default = false;
      });
    }

    const newPlan: PricingPlan = {
      id,
      name: payload.name?.trim() || "Bảng giá mới",
      description: payload.description?.trim() || "",
      is_default: Boolean(payload.is_default),
      hourly_first_hours: Number(payload.hourly_first_hours) || 2,
      hourly_first_price: Number(payload.hourly_first_price) || 259000,
      hourly_next_price: Number(payload.hourly_next_price) || 69000,
      combo_4h_price: Number(payload.combo_4h_price) || 359000,
      combo_6h_price: Number(payload.combo_6h_price) || 416000,
      combo_8h_price: Number(payload.combo_8h_price) || 479000,
      overnight_check_in: payload.overnight_check_in || "22:00",
      overnight_check_out: payload.overnight_check_out || "09:00",
      overnight_weekday_price: Number(payload.overnight_weekday_price) || 409000,
      overnight_weekend_price: Number(payload.overnight_weekend_price) || 509000,
      daily_check_in: payload.daily_check_in || "14:00",
      daily_check_out: payload.daily_check_out || "11:00",
      daily_weekday_price: Number(payload.daily_weekday_price) || 609000,
      daily_weekend_price: Number(payload.daily_weekend_price) || 699000,
      standard_guest_count: Number(payload.standard_guest_count) || 2,
      extra_guest_fee: Number(payload.extra_guest_fee) || 100000,
      holiday_surcharge: Number(payload.holiday_surcharge) || 100000,
      flexible_rate_percent: Number(payload.flexible_rate_percent) || 0,
      created_at: now,
      updated_at: now,
    };

    store.plans.unshift(newPlan);
    writeStore(store);
    return newPlan;
  },

  update(id: string, payload: Partial<PricingPlan>): PricingPlan | null {
    const store = readStore();
    const index = store.plans.findIndex((p) => p.id === id);
    if (index === -1) return null;

    if (payload.is_default) {
      store.plans.forEach((p) => {
        p.is_default = false;
      });
    }

    const existing = store.plans[index];
    const updated: PricingPlan = {
      ...existing,
      ...payload,
      flexible_rate_percent:
        payload.flexible_rate_percent !== undefined
          ? Number(payload.flexible_rate_percent)
          : (existing.flexible_rate_percent || 0),
      id,
      updated_at: new Date().toISOString(),
    };

    store.plans[index] = updated;
    writeStore(store);
    return updated;
  },

  remove(id: string): boolean {
    const store = readStore();
    const prevLength = store.plans.length;
    store.plans = store.plans.filter((p) => p.id !== id);
    if (store.plans.length === prevLength) return false;

    // Remove any property mappings pointing to this plan
    for (const [propId, planId] of Object.entries(store.property_mappings)) {
      if (planId === id) {
        delete store.property_mappings[propId];
      }
    }

    // Ensure at least one default plan exists
    if (store.plans.length > 0 && !store.plans.some((p) => p.is_default)) {
      store.plans[0].is_default = true;
    }

    writeStore(store);
    return true;
  },

  getPropertyPlan(propertyId: string): PricingPlan | null {
    const store = readStore();
    const planId = store.property_mappings[propertyId];
    if (planId) {
      const plan = store.plans.find((p) => p.id === planId);
      if (plan) return plan;
    }
    return store.plans.find((p) => p.is_default) || store.plans[0] || null;
  },

  getPropertyPlanId(propertyId: string): string | null {
    const store = readStore();
    return store.property_mappings[propertyId] || null;
  },

  setPropertyPlan(propertyId: string, pricingPlanId: string | null): void {
    const store = readStore();
    if (pricingPlanId) {
      store.property_mappings[propertyId] = pricingPlanId;
    } else {
      delete store.property_mappings[propertyId];
    }
    writeStore(store);
  },

  calculatePrice(
    plan: PricingPlan,
    params: {
      startAt: Date;
      endAt: Date;
      guestCount?: number;
    },
  ) {
    const { startAt, endAt, guestCount = 1 } = params;
    const durationMinutes = Math.max(
      15,
      Math.round((endAt.getTime() - startAt.getTime()) / 60000),
    );
    const durationHours = durationMinutes / 60;

    const startHour = startAt.getHours();
    const endHour = endAt.getHours();

    // Helper: kiểm tra đêm cuối tuần (T6, T7, CN)
    const isWeekendNight = (d: Date) => {
      const day = d.getDay();
      return day === 5 || day === 6 || day === 0; // T6, T7, CN
    };

    let baseSubtotal = 0;
    let ruleLabel = "";
    let stayType: "HOURLY" | "OVERNIGHT" | "DAILY" | "MULTI_DAY" = "HOURLY";
    let nightsCount = 0;

    // Tính số ngày chênh lệch lịch giữa ngày nhận và ngày trả
    const dStart = new Date(startAt.getFullYear(), startAt.getMonth(), startAt.getDate());
    const dEnd = new Date(endAt.getFullYear(), endAt.getMonth(), endAt.getDate());
    const calendarDaysDiff = Math.max(0, Math.round((dEnd.getTime() - dStart.getTime()) / (1000 * 60 * 60 * 24)));
    // -------------------------------------------------------------
    // TÍNH TOÁN CÔNG THỨC THEO BẢNG GIÁ & CÁC TRƯỜNG HỢP (ẢNH 1 & 2)
    // -------------------------------------------------------------
    // Helper tính giá theo giờ / combo trong 1 khoảng thời gian
    const getHourlyOrComboPrice = (h: number, sHour: number, eHour: number) => {
      if (h <= 0) return { price: 0, label: "" };

      const comboDaytimePrice = plan.combo_8h_price || 479000;
      const combo6hPrice = plan.combo_6h_price || 416000;
      const combo4hPrice = plan.combo_4h_price || 359000;
      const firstHoursPrice = plan.hourly_first_price || 259000;
      const nextHourPrice = plan.hourly_next_price || 69000;

      // 1. Combo 6h (416k) & combo 6h + lẻ: ví dụ 15h - 21h (6h), 13h - 21h (8h: combo 6h + 2h lẻ = 554k)
      // Lưu ý: Combo 6h áp dụng khi kết thúc muộn nhất là 21h (15h-21h, 13h-21h).
      // Khi kết thúc 22h (ví dụ 14h - 22h), áp dụng combo 479k + 3h lẻ = 686k
      if (sHour >= 13 && eHour <= 21 && h >= 5.5 && h <= 8.5) {
        if (Math.round(h) === 6) {
          return { price: combo6hPrice, label: "combo 6h" };
        }
        const extraH = Math.ceil(h - 6);
        return {
          price: combo6hPrice + extraH * nextHourPrice,
          label: `combo 6h + ${extraH}h lẻ`,
        };
      }

      // 2. Nếu thời gian rơi vào hoặc bao gồm khung ban ngày 10h - 19h (9 tiếng) hoặc từ 10h - 21h, 12h - 21h, 14h - 19h, 14h - 22h...
      // Khung combo 479k: 10h - 19h (hoặc tính là combo ban ngày 479k + giờ lẻ vượt quá 19h)
      if (h >= 5 && (sHour >= 10 && sHour <= 14) && (eHour >= 19 || h >= 8)) {
        if (h <= 9 && eHour <= 19) {
          return { price: comboDaytimePrice, label: "combo 479k" };
        }
        const extraHours = Math.max(0, eHour - 19);
        if (extraHours > 0) {
          return {
            price: comboDaytimePrice + extraHours * nextHourPrice,
            label: `combo 479k + ${extraHours}h lẻ`,
          };
        }
        return { price: comboDaytimePrice, label: "combo 479k" };
      }

      // Trường hợp 10h - 15h (5h): ảnh 1 ghi "combo 6h + 1h lẻ" (tổng 5h lẻ so với 4h combo) hoặc combo 416k + 69k
      if (h === 5 && sHour === 10) {
        return { price: combo6hPrice + nextHourPrice, label: "combo 6h + 1h lẻ" };
      }

      // 3. Combo 4h (359k)
      if (h >= 3.5 && h <= 4.5) {
        return { price: combo4hPrice, label: "combo 4h" };
      }

      // 4. Giờ lẻ thông thường (259k/2h đầu + 69k/h tiếp theo)
      if (h <= (plan.hourly_first_hours || 2)) {
        return { price: firstHoursPrice, label: `${h}h lẻ` };
      }
      const extraH = Math.ceil(h - (plan.hourly_first_hours || 2));
      return {
        price: firstHoursPrice + extraH * nextHourPrice,
        label: `${plan.hourly_first_hours}h đầu + ${extraH}h lẻ`,
      };
    };

    // PHÂN LOẠI CÁC TRƯỜNG HỢP:
    // Case A: Đặt theo ngày (Daily checkin 14h - checkout 11h hoặc tương tự qua 1 hay nhiều ngày)
    // Case B: Đặt qua đêm (Overnight checkin 22h/23h - checkout 9h/11h/12h/18h/21h hôm sau)
    // Case C: Trong ngày (Hourly / Combos)

    const isStartOvernight = startHour >= 21 || startHour <= 3;
    const isEndNextDayMorning = calendarDaysDiff === 1 && endHour <= 11;
    const isMultiDayOvernight = calendarDaysDiff >= 2 && isStartOvernight;

    if (calendarDaysDiff >= 1 && isStartOvernight) {
      // -----------------------------------------------------------
      // BẮT ĐẦU TỪ BAN ĐÊM (QUA ĐÊM + ...)
      // -----------------------------------------------------------
      stayType = "OVERNIGHT";
      nightsCount = 1;
      const isWeekend = isWeekendNight(startAt);
      const overnightBasePrice = isWeekend
        ? (plan.overnight_weekend_price || 509000)
        : (plan.overnight_weekday_price || 409000);

      // Case: 22h/23h ngày 1 -> 22h ngày 2/3 (qua đêm + 1 ngày + ...)
      if (calendarDaysDiff === 2) {
        // 22h ngày 16 -> 22h ngày 18 (2 ngày sau): "qua đêm + 1day + combo 479+3h lẻ"
        const dayPrice = isWeekendNight(new Date(startAt.getTime() + 24 * 3600 * 1000))
          ? (plan.daily_weekend_price || 699000)
          : (plan.daily_weekday_price || 609000);
        const dayPortion = getHourlyOrComboPrice(endHour > 11 ? endHour - 11 : 0, 11, endHour);

        baseSubtotal = overnightBasePrice + dayPrice + dayPortion.price;
        ruleLabel = `qua đêm + 1day + ${dayPortion.label || "lẻ"}`;
      } else if (endHour <= 9) {
        // Qua đêm đúng chuẩn (checkout <= 9h)
        baseSubtotal = overnightBasePrice;
        ruleLabel = `qua đêm (${isWeekend ? "Cuối tuần" : "Ngày thường"})`;
      } else if (endHour <= 12) {
        // Ví dụ: 22h -> 12h: "qua đêm + 3h lẻ" (checkout chuẩn 9h, trả 12h = muộn 3h)
        const lateHours = endHour - 9;
        const extraFee = lateHours * (plan.hourly_next_price || 69000);
        baseSubtotal = overnightBasePrice + extraFee;
        ruleLabel = `qua đêm + ${lateHours}h lẻ`;
      } else if (endHour <= 19) {
        // Ví dụ: 22h -> 18h: "qua đêm + combo 479k" (khách ở nối tiếp combo ban ngày)
        const comboDaytime = plan.combo_8h_price || 479000;
        baseSubtotal = overnightBasePrice + comboDaytime;
        ruleLabel = "qua đêm + combo 479k";
      } else {
        // Ví dụ: 23h -> 21h hôm sau: "qua đêm + combo 479k + 2h lẻ" (19h đến 21h là 2h lẻ)
        const comboDaytime = plan.combo_8h_price || 479000;
        const extraHours = Math.max(0, endHour - 19);
        const extraFee = extraHours * (plan.hourly_next_price || 69000);
        baseSubtotal = overnightBasePrice + comboDaytime + extraFee;
        ruleLabel = `qua đêm + combo 479k + ${extraHours}h lẻ`;
      }
    } else if (calendarDaysDiff >= 1 && (startHour >= 12 || calendarDaysDiff >= 2 || durationHours >= 20)) {
      // -----------------------------------------------------------
      // BẮT ĐẦU BAN NGÀY QUA HÔM SAU (THEO NGÀY ĐÊM 14h - 11h HOẶC NHIỀU NGÀY)
      // -----------------------------------------------------------
      stayType = calendarDaysDiff >= 2 ? "MULTI_DAY" : "DAILY";
      nightsCount = calendarDaysDiff;

      // Tính số đêm ngày thường và cuối tuần
      let weekdayNights = 0;
      let weekendNights = 0;
      let totalDailyBase = 0;

      for (let i = 0; i < calendarDaysDiff; i++) {
        const nightDate = new Date(dStart.getTime() + i * 24 * 60 * 60 * 1000);
        if (isWeekendNight(nightDate)) {
          weekendNights++;
          totalDailyBase += (plan.daily_weekend_price || 699000);
        } else {
          weekdayNights++;
          totalDailyBase += (plan.daily_weekday_price || 609000);
        }
      }

      // Kiểm tra nhận sớm và trả muộn so với khung chuẩn 14h - 11h
      const earlyHours = startHour < 14 ? Math.max(0, 14 - startHour) : 0;
      const lateHours = endHour > 11 ? Math.max(0, endHour - 11) : 0;

      // Case: 18h ngày 16/10 -> 21h ngày 18/10 (2 days + combo 479k + 2h lẻ)
      if (calendarDaysDiff >= 2 && lateHours >= 8) {
        const remainingPortion = getHourlyOrComboPrice(lateHours, 11, endHour);
        baseSubtotal = totalDailyBase + remainingPortion.price;
        ruleLabel = `${calendarDaysDiff} day + ${remainingPortion.label}`;
      } else if (lateHours === 0 && earlyHours === 0) {
        // Đúng khung chuẩn 14h -> 11h
        baseSubtotal = totalDailyBase;
        ruleLabel = calendarDaysDiff === 1 ? "1 ngày" : `${calendarDaysDiff} ngày`;
      } else if (lateHours === 0 && earlyHours > 0) {
        // Nhận sớm: ví dụ 12h -> 11h hôm sau (1days + 2h sớm)
        const earlyFee = earlyHours * (plan.hourly_next_price || 69000);
        baseSubtotal = totalDailyBase + earlyFee;
        ruleLabel = `1days + ${earlyHours}h sớm`;
      } else if (earlyHours === 0 && lateHours <= 4) {
        // Trả muộn ít: ví dụ 14h -> 15h hôm sau (1days + 4h muộn tính từ 11h)
        const lateFee = lateHours * (plan.hourly_next_price || 69000);
        baseSubtotal = totalDailyBase + lateFee;
        ruleLabel = `1days + ${lateHours}h muộn`;
      } else if (lateHours >= 5 && lateHours <= 8 && endHour <= 19) {
        // Ví dụ: 14h -> 19h hôm sau: "1day + combo 479k"
        const comboDaytime = plan.combo_8h_price || 479000;
        baseSubtotal = totalDailyBase + comboDaytime;
        ruleLabel = "1day + combo 479k";
      } else if (lateHours > 8) {
        // Ví dụ: 14h -> 21h hôm sau: "1day + combo 479k + 2h lẻ"
        // Ví dụ: 14h -> 22h hôm sau: "1day + combo 479k + 3h lẻ"
        const comboDaytime = plan.combo_8h_price || 479000;
        const extraHours = Math.max(0, endHour - 19);
        const extraFee = extraHours * (plan.hourly_next_price || 69000);
        baseSubtotal = totalDailyBase + comboDaytime + extraFee;
        ruleLabel = `1day + combo 479k + ${extraHours}h lẻ`;
      } else {
        // Nhận sau 14h và trả trước 11h: vẫn tính trọn ngày
        // Ví dụ: 14h...21h ngày 16/10 -> 11h ngày 17/10: 1 ngày (609k)
        baseSubtotal = totalDailyBase;
        ruleLabel = "1 ngày";
      }
    } else {
      // -----------------------------------------------------------
      // TRONG NGÀY (HOURLY / COMBO LẺ)
      // -----------------------------------------------------------
      stayType = "HOURLY";
      nightsCount = 0;
      const res = getHourlyOrComboPrice(durationHours, startHour, endHour);
      baseSubtotal = res.price;
      ruleLabel = res.label || `Giờ lẻ (${durationHours}h)`;
    }

    // 4. Điều chỉnh giá linh hoạt (% tăng hoặc giảm)
    const flexibleRatePercent = Number(plan.flexible_rate_percent || 0);
    const flexibleAdjustment = Math.round(baseSubtotal * (flexibleRatePercent / 100));
    const adjustedSubtotal = Math.max(0, baseSubtotal + flexibleAdjustment);

    // 5. Phụ thu khách thêm (tính theo số đêm nếu ở theo ngày, hoặc tính 1 lần nếu theo giờ/1 đêm)
    const standardGuests =
      plan.standard_guest_count !== undefined
        ? Number(plan.standard_guest_count)
        : 2;
    let extraGuests = 0;
    let extraGuestFee = 0;
    if (guestCount > standardGuests) {
      extraGuests = guestCount - standardGuests;
      const nightMultiplier = Math.max(1, nightsCount);
      extraGuestFee = extraGuests * (plan.extra_guest_fee || 100000) * nightMultiplier;
    }

    const total = adjustedSubtotal + extraGuestFee;

    const percentText = flexibleRatePercent > 0 ? `+${flexibleRatePercent}%` : `${flexibleRatePercent}%`;
    const pricingRuleName =
      flexibleRatePercent !== 0
        ? `${plan.name} — ${ruleLabel} (${percentText})`
        : `${plan.name} — ${ruleLabel}`;

    return {
      subtotal: adjustedSubtotal,
      room_price: adjustedSubtotal,
      base_subtotal: baseSubtotal,
      stay_type: stayType,
      nights_count: nightsCount,
      duration_hours: Math.round(durationHours * 10) / 10,
      duration_minutes: durationMinutes,
      flexible_rate_percent: flexibleRatePercent,
      flexible_rate_adjustment: flexibleAdjustment,
      standard_guest_count: standardGuests,
      extra_guest_count: extraGuests,
      extra_guest_fee: extraGuestFee,
      extra_guest_unit_price: plan.extra_guest_fee || 100000,
      holiday_surcharge: 0,
      discount: 0,
      tax: 0,
      total,
      pricing_rule_name: pricingRuleName,
      currency: "VND",
    };
  },

  async syncPropertyPlanToDatabase(
    propertyId: string,
    pricingPlanId?: string | null,
  ): Promise<void> {
    try {
      const plan =
        pricingPlanId !== undefined
          ? pricingPlanId
            ? this.getById(pricingPlanId)
            : null
          : this.getPropertyPlan(propertyId);

      const { data: rooms, error: roomsErr } = await supabaseAdmin
        .from("rooms")
        .select("id, name")
        .eq("property_id", propertyId);

      if (roomsErr || !rooms || rooms.length === 0) return;

      const roomIds = rooms.map((r) => r.id);

      if (plan) {
        const flexFactor = 1 + (Number(plan.flexible_rate_percent) || 0) / 100;
        const hourlyRate = Math.round(
          (plan.hourly_first_price / Math.max(1, plan.hourly_first_hours)) * flexFactor,
        );
        const dailyRate = Math.round(plan.daily_weekday_price * flexFactor);

        // 1. Update rooms base prices in Supabase database
        for (const room of rooms) {
          await supabaseAdmin
            .from("rooms")
            .update({
              base_hourly_price: hourlyRate,
              base_daily_price: dailyRate,
              updated_at: new Date().toISOString(),
            })
            .eq("id", room.id);
        }

        // 2. Synchronize weekend pricing rules in Supabase database
        const weekendHourlyRate = Math.round(
          hourlyRate * (plan.daily_weekend_price / Math.max(1, plan.daily_weekday_price)),
        );

        for (const roomId of roomIds) {
          await supabaseAdmin
            .from("pricing_rules")
            .delete()
            .eq("room_id", roomId)
            .like("rule_name", "[Bảng giá]%");

          const weekendRules = [
            {
              room_id: roomId,
              rule_name: `[Bảng giá] ${plan.name} - Thứ 6`,
              day_of_week: 5,
              start_time: "00:00:00",
              end_time: "23:59:59",
              min_duration_minutes: 60,
              max_duration_minutes: 1440,
              price: weekendHourlyRate,
              priority: 20,
              active: true,
            },
            {
              room_id: roomId,
              rule_name: `[Bảng giá] ${plan.name} - Thứ 7`,
              day_of_week: 6,
              start_time: "00:00:00",
              end_time: "23:59:59",
              min_duration_minutes: 60,
              max_duration_minutes: 1440,
              price: weekendHourlyRate,
              priority: 20,
              active: true,
            },
            {
              room_id: roomId,
              rule_name: `[Bảng giá] ${plan.name} - Chủ nhật`,
              day_of_week: 0,
              start_time: "00:00:00",
              end_time: "23:59:59",
              min_duration_minutes: 60,
              max_duration_minutes: 1440,
              price: weekendHourlyRate,
              priority: 20,
              active: true,
            },
          ];

          await supabaseAdmin.from("pricing_rules").insert(weekendRules);
        }
      } else {
        // Plan removed: delete auto-generated pricing rules
        for (const roomId of roomIds) {
          await supabaseAdmin
            .from("pricing_rules")
            .delete()
            .eq("room_id", roomId)
            .like("rule_name", "[Bảng giá]%");
        }
      }
    } catch (err) {
      console.error(
        `Failed to sync property ${propertyId} plan to database:`,
        err,
      );
    }
  },

  async syncAllPropertiesToDatabase(): Promise<void> {
    try {
      const { data: properties } = await supabaseAdmin
        .from("properties")
        .select("id");

      if (!properties || properties.length === 0) return;

      for (const prop of properties) {
        await this.syncPropertyPlanToDatabase(prop.id);
      }
    } catch (err) {
      console.error("Failed to sync all properties to database:", err);
    }
  },
};
