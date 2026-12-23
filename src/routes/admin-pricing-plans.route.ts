import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createUserSupabaseClient, supabaseAdmin } from "../lib/supabase.js";
import { authenticate } from "../middleware/auth.js";
import { pricingPlanService } from "../services/pricing-plan.service.js";

const amount = z.coerce.number().int().nonnegative();
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/);
const comboClock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const minuteOfDay = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const hourlyCombo = z.object({
  hours: z.number().min(0.25).max(23.75).multipleOf(0.25),
  start_time: comboClock,
  end_time: comboClock,
  price: z.number().int().nonnegative().max(9_999_999_999),
  next_hour_price: z.number().int().nonnegative().max(9_999_999_999),
}).refine(({ hours, start_time, end_time }) =>
  (minuteOfDay(end_time) - minuteOfDay(start_time) + 1440) % 1440 >= hours * 60);
const pricingFields = z.object({
  name: z.string().trim().min(1),
  description: z.string().trim().nullable().transform((value) => value ?? ""),
  is_default: z.boolean(),
  hourly_first_hours: z.coerce.number().int().positive(),
  hourly_fallback_enabled: z.boolean(),
  hourly_first_price: amount,
  hourly_next_price: amount,
  combo_4h_price: amount,
  combo_6h_price: amount,
  combo_8h_price: amount,
  hourly_combos_enabled: z.boolean(),
  hourly_combos: z.array(hourlyCombo).max(50),
  overnight_check_in: clock,
  overnight_check_out: clock,
  overnight_weekday_price: amount,
  overnight_weekend_price: amount,
  daily_check_in: clock,
  daily_check_out: clock,
  daily_weekday_price: amount,
  daily_weekend_price: amount,
  standard_guest_count: z.coerce.number().int().positive(),
  extra_guest_fee: amount,
  holiday_surcharge: amount,
  flexible_rate_percent: z.coerce.number().min(-100),
}).partial();

export async function adminPricingPlansRoute(app: FastifyInstance) {
  async function requireAdmin(request: any) {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!token) throw new Error("UNAUTHORIZED");

    try {
      const userClient = createUserSupabaseClient(token);
      const { data, error } = await userClient.rpc("is_admin");
      if (!error && data === true) {
        return;
      }
    } catch {
      // Fall through to database check
    }

    const actorId = request.user?.id;
    if (actorId) {
      const { data: roleRow } = await supabaseAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", actorId)
        .single();

      if (roleRow && ["SUPER_ADMIN", "ADMIN", "STAFF"].includes(roleRow.role)) {
        return;
      }
    }

    throw new Error("ADMIN_REQUIRED");
  }

  // GET /api/admin/pricing-plans
  app.get(
    "/api/admin/pricing-plans",
    { preHandler: authenticate },
    async (request, reply) => {
      try {
        await requireAdmin(request);

        const plans = await pricingPlanService.list();
        return reply.header("Cache-Control", "no-store").send({
          success: true,
          data: plans,
        });
      } catch (err: any) {
        if (err?.message === "ADMIN_REQUIRED") {
          return reply.status(403).send({ success: false, message: "Admin access required" });
        }
        if (err?.message === "UNAUTHORIZED") {
          return reply.status(401).send({ success: false, message: "Missing token" });
        }
        return reply.status(500).send({ success: false, message: err?.message || "Internal error" });
      }
    },
  );

  // GET /api/admin/pricing-plans/:id
  app.get(
    "/api/admin/pricing-plans/:id",
    { preHandler: authenticate },
    async (request, reply) => {
      try {
        await requireAdmin(request);

        const { id } = request.params as { id: string };
        const plan = await pricingPlanService.getById(id);
        if (!plan) {
          return reply.status(404).send({ success: false, message: "Pricing plan not found" });
        }

        return reply.header("Cache-Control", "no-store").send({
          success: true,
          data: plan,
        });
      } catch (err: any) {
        if (err?.message === "ADMIN_REQUIRED") {
          return reply.status(403).send({ success: false, message: "Admin access required" });
        }
        if (err?.message === "UNAUTHORIZED") {
          return reply.status(401).send({ success: false, message: "Missing token" });
        }
        return reply.status(500).send({ success: false, message: err?.message || "Internal error" });
      }
    },
  );

  // POST /api/admin/pricing-plans
  app.post(
    "/api/admin/pricing-plans",
    { preHandler: authenticate },
    async (request, reply) => {
      try {
        await requireAdmin(request);

        const body = pricingFields.safeParse(request.body);
        if (!body.success || !body.data.name) {
          return reply.status(400).send({ success: false, message: "Tên hoặc thông tin bảng giá không hợp lệ" });
        }

        const newPlan = await pricingPlanService.create(body.data);

        // Async sync in background to prevent timeout
        void pricingPlanService.syncAllPropertiesToDatabase().catch((e) => {
          console.error("Background sync all properties error:", e);
        });

        return reply.status(201).send({
          success: true,
          data: newPlan,
        });
      } catch (err: any) {
        if (err?.message === "ADMIN_REQUIRED") {
          return reply.status(403).send({ success: false, message: "Admin access required" });
        }
        if (err?.message === "UNAUTHORIZED") {
          return reply.status(401).send({ success: false, message: "Missing token" });
        }
        return reply.status(500).send({ success: false, message: err?.message || "Internal error" });
      }
    },
  );

  // PUT /api/admin/pricing-plans/:id
  app.put(
    "/api/admin/pricing-plans/:id",
    { preHandler: authenticate },
    async (request, reply) => {
      try {
        await requireAdmin(request);

        const { id } = request.params as { id: string };
        const body = pricingFields.safeParse(request.body);
        if (!body.success || !Object.keys(body.data).length) {
          return reply.status(400).send({ success: false, message: "Thông tin bảng giá không hợp lệ" });
        }

        const updated = await pricingPlanService.update(id, body.data);
        if (!updated) {
          return reply.status(404).send({ success: false, message: "Pricing plan not found" });
        }

        // Async sync in background to prevent timeout
        void pricingPlanService.syncAllPropertiesToDatabase().catch((e) => {
          console.error("Background sync all properties error:", e);
        });

        return reply.send({
          success: true,
          data: updated,
        });
      } catch (err: any) {
        if (err?.message === "ADMIN_REQUIRED") {
          return reply.status(403).send({ success: false, message: "Admin access required" });
        }
        if (err?.message === "UNAUTHORIZED") {
          return reply.status(401).send({ success: false, message: "Missing token" });
        }
        return reply.status(500).send({ success: false, message: err?.message || "Internal error" });
      }
    },
  );

  // DELETE /api/admin/pricing-plans/:id
  app.delete(
    "/api/admin/pricing-plans/:id",
    { preHandler: authenticate },
    async (request, reply) => {
      try {
        await requireAdmin(request);

        const { id } = request.params as { id: string };
        const ok = await pricingPlanService.remove(id);
        if (!ok) {
          return reply.status(404).send({ success: false, message: "Pricing plan not found" });
        }

        // Async sync in background to prevent timeout
        void pricingPlanService.syncAllPropertiesToDatabase().catch((e) => {
          console.error("Background sync all properties error:", e);
        });

        return reply.send({
          success: true,
          message: "Pricing plan deleted successfully",
        });
      } catch (err: any) {
        if (err?.message === "ADMIN_REQUIRED") {
          return reply.status(403).send({ success: false, message: "Admin access required" });
        }
        if (err?.message === "UNAUTHORIZED") {
          return reply.status(401).send({ success: false, message: "Missing token" });
        }
        return reply.status(500).send({ success: false, message: err?.message || "Internal error" });
      }
    },
  );
}
