import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { supabaseAdmin } from "../lib/supabase.js";
import { calculateRoomPrice, UnpricedStayError } from "./pricing-calculation.js";

export interface HourlyCombo {
  hours: number;
  start_time: string;
  end_time: string;
  price: number;
  next_hour_price: number;
}

export interface PricingPlan {
  id: string;
  name: string;
  description?: string;
  is_default?: boolean;

  // Giờ lẻ & combo lẻ
  hourly_first_hours: number; // e.g. 2
  hourly_fallback_enabled?: boolean;
  hourly_first_price: number; // e.g. 259000
  hourly_next_price: number; // e.g. 69000
  combo_4h_price: number; // e.g. 359000
  combo_6h_price: number; // e.g. 416000 (hoặc 399000)
  combo_8h_price: number; // e.g. 479000 (combo 10h-19h)
  hourly_combos_enabled?: boolean;
  hourly_combos?: HourlyCombo[];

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
const DATA_FILE = process.env.PRICING_STORE_FILE || path.resolve(__dirname, "../../data/pricing-plans.json");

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

function localStore(): PricingStore {
  if (!fs.existsSync(DATA_FILE)) {
    return { plans: [{ ...defaultInitialPlan }], property_mappings: {} };
  }
  return parseStore(JSON.parse(fs.readFileSync(DATA_FILE, "utf-8")));
}

function parseStore(value: unknown): PricingStore {
  const store = value as PricingStore;
  if (!store || !Array.isArray(store.plans) || !store.property_mappings ||
      typeof store.property_mappings !== "object" || Array.isArray(store.property_mappings)) {
    throw new Error("Invalid pricing plan store");
  }
  return store;
}

const databaseStore = process.env.PRICING_STORE_BACKEND === "supabase";

async function databaseSnapshot() {
  const { data, error } = await supabaseAdmin
    .from("pricing_plan_store")
    .select("snapshot, revision")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw new Error("Could not read pricing plans", { cause: error });
  return data;
}

async function readStore(): Promise<PricingStore> {
  const row = databaseStore ? await databaseSnapshot() : null;
  return row ? parseStore(row.snapshot) : localStore();
}

async function changeStore<T>(modify: (store: PricingStore) => T): Promise<T> {
  if (!databaseStore) {
    const store = localStore();
    const result = modify(store);
    if (result === null || result === false) return result;
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    const temp = DATA_FILE + "." + crypto.randomUUID() + ".tmp";
    try {
      fs.writeFileSync(temp, JSON.stringify(store, null, 2), "utf-8");
      fs.renameSync(temp, DATA_FILE);
    } finally {
      fs.rmSync(temp, { force: true });
    }
    return result;
  }

  // Retry when another request has saved a new revision since our read.
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await databaseSnapshot();
    const store = row ? parseStore(row.snapshot) : localStore();
    const result = modify(store);
    if (result === null || result === false) return result;
    const saved = { snapshot: store, revision: crypto.randomUUID() };
    const { data, error } = await (row
      ? supabaseAdmin.from("pricing_plan_store").update(saved).eq("id", 1).eq("revision", row.revision)
      : supabaseAdmin.from("pricing_plan_store").upsert({ ...saved, id: 1 }, { onConflict: "id", ignoreDuplicates: true }))
      .select("id");
    if (error) throw new Error("Could not save pricing plans", { cause: error });
    if (data?.length) return result;
  }
  throw new Error("Pricing plans were changed by another request. Please retry.");
}

function propertyPlan(store: PricingStore, propertyId: string) {
  const planId = store.property_mappings[propertyId] || null;
  const plan = store.plans.find((item) => item.id === planId)
    ?? store.plans.find((item) => item.is_default)
    ?? store.plans[0]
    ?? null;
  return { plan, planId };
}

export const pricingPlanService = {
  async list(): Promise<PricingPlan[]> {
    return (await readStore()).plans;
  },

  async getById(id: string): Promise<PricingPlan | null> {
    return (await readStore()).plans.find((plan) => plan.id === id) ?? null;
  },

  async getDefaultPlan(): Promise<PricingPlan | null> {
    const plans = (await readStore()).plans;
    return plans.find((plan) => plan.is_default) ?? plans[0] ?? null;
  },

  async create(payload: Partial<PricingPlan>): Promise<PricingPlan> {
    const now = new Date().toISOString();
    const plan: PricingPlan = {
      ...defaultInitialPlan,
      ...payload,
      id: crypto.randomUUID(),
      name: payload.name?.trim() || "Bảng giá mới",
      description: payload.description?.trim() || "",
      is_default: Boolean(payload.is_default),
      created_at: now,
      updated_at: now,
    };
    return changeStore((store) => {
      if (plan.is_default) store.plans.forEach((item) => { item.is_default = false; });
      store.plans.unshift(plan);
      return plan;
    });
  },

  async update(id: string, payload: Partial<PricingPlan>): Promise<PricingPlan | null> {
    return changeStore((store) => {
      const index = store.plans.findIndex((plan) => plan.id === id);
      if (index === -1) return null;
      if (payload.is_default) store.plans.forEach((plan) => { plan.is_default = false; });
      const updated = { ...store.plans[index], ...payload, id, updated_at: new Date().toISOString() };
      store.plans[index] = updated;
      return updated;
    });
  },

  async remove(id: string): Promise<boolean> {
    return changeStore((store) => {
      const index = store.plans.findIndex((plan) => plan.id === id);
      if (index === -1) return false;
      store.plans.splice(index, 1);
      for (const [propertyId, planId] of Object.entries(store.property_mappings)) {
        if (planId === id) delete store.property_mappings[propertyId];
      }
      if (store.plans.length && !store.plans.some((plan) => plan.is_default)) {
        store.plans[0].is_default = true;
      }
      return true;
    });
  },

  async getPropertyPlan(propertyId: string): Promise<PricingPlan | null> {
    return propertyPlan(await readStore(), propertyId).plan;
  },

  async getPropertyPlans(propertyIds: Iterable<string>) {
    const store = await readStore();
    return new Map(Array.from(propertyIds, (id) => [id, propertyPlan(store, id)]));
  },

  async setPropertyPlan(propertyId: string, pricingPlanId: string | null): Promise<void> {
    await changeStore((store) => {
      if (pricingPlanId) store.property_mappings[propertyId] = pricingPlanId;
      else delete store.property_mappings[propertyId];
    });
  },

  calculatePrice: calculateRoomPrice,

  quotePrice(...args: Parameters<typeof calculateRoomPrice>) {
    try {
      return calculateRoomPrice(...args);
    } catch (error) {
      if (error instanceof UnpricedStayError) return null;
      throw error;
    }
  },

  async syncPropertyPlanToDatabase(
    propertyId: string,
    pricingPlanId?: string | null,
  ): Promise<void> {
    try {
      const plan =
        pricingPlanId !== undefined
          ? pricingPlanId
            ? await this.getById(pricingPlanId)
            : null
          : await this.getPropertyPlan(propertyId);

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
