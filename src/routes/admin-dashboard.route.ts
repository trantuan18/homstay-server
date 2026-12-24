import { FastifyInstance } from "fastify";
import { authenticate } from "../middleware/auth.js";
import { supabaseAdmin, createUserSupabaseClient } from "../lib/supabase.js";
import { roomOccupancyPercent } from "../utils/room-occupancy.js";

const PAGE_SIZE = 500;

async function readDashboardRows<T>(
  readPage: (start: number, end: number) => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
  }>,
) {
  const rows: T[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const { data, error } = await readPage(start, start + PAGE_SIZE - 1);
    if (error) return { rows, error };
    if (!data) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  return { rows, error: null };
}

async function requireAdmin(request: any, reply: any) {
  const authHeader = request.headers.authorization;

  if (!authHeader?.startsWith("Bearer ")) {
    reply.code(401).send({
      success: false,
      message: "Missing access token",
    });
    return null;
  }

  const token = authHeader.substring(7);

  const userClient = createUserSupabaseClient(token);

  const { data, error } = await userClient.rpc("is_admin");

  if (error || data !== true) {
    reply.code(403).send({
      success: false,
      message: "ADMIN_REQUIRED",
    });
    return null;
  }

  return true;
}

export async function adminDashboardRoute(app: FastifyInstance) {
  /**
   * GET /api/admin/dashboard
   */
  app.get(
    "/api/admin/dashboard",
    { preHandler: authenticate },
    async (request, reply) => {
      const isAdmin = await requireAdmin(request, reply);

      if (!isAdmin) return;

      const query = request.query as {
        property_id?: string;
        from?: string;
        to?: string;
      };

      /*
       * Mặc định thống kê từ đầu tháng
       * đến thời điểm hiện tại.
       */
      const now = new Date();

      const defaultFrom = new Date(now.getFullYear(), now.getMonth(), 1);

      const fromValue = query.from ?? defaultFrom.toISOString();

      const toValue = query.to ?? now.toISOString();

      const parseDateBound = (
        value: string,
        endOfDay: boolean,
      ): Date | null => {
        const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
        if (dateOnlyMatch) {
          const [, year, month, day] = dateOnlyMatch;
          const date = new Date(
            `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`,
          );
          if (
            date.getUTCFullYear() !== Number(year) ||
            date.getUTCMonth() + 1 !== Number(month) ||
            date.getUTCDate() !== Number(day)
          ) {
            return null;
          }
          return date;
        }

        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
      };

      const from = parseDateBound(fromValue, false);
      const to = parseDateBound(toValue, true);

      if (!from || !to || from > to) {
        return reply.code(400).send({
          success: false,
          message: "INVALID_DATE_RANGE",
        });
      }

      /*
       * =========================
       * BOOKINGS
       * =========================
       */

      let bookingsQuery = supabaseAdmin
        .from("bookings")
        .select(
          `
          id,
          status,
          payment_status,
          total,
          currency,
          start_at,
          end_at,
          property_id,
          room_id
        `,
        )
        .gte("created_at", from.toISOString())
        .lte("created_at", to.toISOString());

      if (query.property_id) {
        bookingsQuery = bookingsQuery.eq("property_id", query.property_id);
      }

      const { data: bookings, error: bookingsError } = await bookingsQuery;

      if (bookingsError) {
        return reply.code(500).send({
          success: false,
          message: bookingsError.message,
        });
      }

      const bookingRows = bookings ?? [];

      /*
       * =========================
       * BOOKING COUNTS
       * =========================
       */

      const bookingStats = {
        total: bookingRows.length,
        pending: 0,
        confirmed: 0,
        checked_in: 0,
        checked_out: 0,
        cancelled: 0,
        expired: 0,
        no_show: 0,
      };

      for (const booking of bookingRows) {
        switch (booking.status) {
          case "PENDING":
            bookingStats.pending++;
            break;

          case "CONFIRMED":
            bookingStats.confirmed++;
            break;

          case "CHECKED_IN":
            bookingStats.checked_in++;
            break;

          case "CHECKED_OUT":
            bookingStats.checked_out++;
            break;

          case "CANCELLED":
            bookingStats.cancelled++;
            break;

          case "EXPIRED":
            bookingStats.expired++;
            break;

          case "NO_SHOW":
            bookingStats.no_show++;
            break;
        }
      }

      /*
       * =========================
       * REVENUE
       * =========================
       *
       * Chỉ tính booking:
       * CONFIRMED
       * CHECKED_IN
       * CHECKED_OUT
       *
       * và payment đã PAID/PARTIAL.
       */

      let revenue = 0;
      let paidRevenue = 0;
      let partialRevenue = 0;

      for (const booking of bookingRows) {
        const total = Number(booking.total ?? 0);

        if (
          booking.status === "CONFIRMED" ||
          booking.status === "CHECKED_IN" ||
          booking.status === "CHECKED_OUT"
        ) {
          revenue += total;
        }

        if (booking.payment_status === "PAID") {
          paidRevenue += total;
        }

        if (booking.payment_status === "PARTIAL") {
          partialRevenue += total;
        }
      }

      /*
       * =========================
       * PROPERTIES
       * =========================
       */

      let propertiesQuery = supabaseAdmin
        .from("properties")
        .select("id, status")
        .order("id");

      if (query.property_id) {
        propertiesQuery = propertiesQuery.eq("id", query.property_id);
      }

      const { rows: propertyRows, error: propertiesError } =
        await readDashboardRows((start, end) =>
          propertiesQuery.range(start, end),
        );

      if (propertiesError) {
        return reply.code(500).send({
          success: false,
          message: propertiesError.message,
        });
      }

      const propertyStats = {
        total: propertyRows.length,
        active: propertyRows.filter((p) => p.status === "ACTIVE").length,
        inactive: propertyRows.filter((p) => p.status === "INACTIVE").length,
        suspended: propertyRows.filter((p) => p.status === "SUSPENDED").length,
      };

      /*
       * =========================
       * ROOMS
       * =========================
       */

      let roomsQuery = supabaseAdmin
        .from("rooms")
        .select("id, status, property_id")
        .order("id");

      if (query.property_id) {
        roomsQuery = roomsQuery.eq("property_id", query.property_id);
      }

      const { rows: roomRows, error: roomsError } = await readDashboardRows(
        (start, end) => roomsQuery.range(start, end),
      );

      if (roomsError) {
        return reply.code(500).send({
          success: false,
          message: roomsError.message,
        });
      }

      const roomStats = {
        total: roomRows.length,
        available: roomRows.filter((r) => r.status === "AVAILABLE").length,
        maintenance: roomRows.filter((r) => r.status === "MAINTENANCE").length,
        inactive: roomRows.filter((r) => r.status === "INACTIVE").length,
      };

      const activePropertyIds = new Set(
        propertyRows.filter((property) => property.status === "ACTIVE").map((property) => property.id),
      );
      const activeRoomIds = new Set(
        roomRows
          .filter((room) => room.status === "AVAILABLE" && activePropertyIds.has(room.property_id))
          .map((room) => room.id),
      );
      let occupancyPercent: number | null = null;
      if (activeRoomIds.size > 0) {
        let occupancyQuery = supabaseAdmin
          .from("bookings")
          .select("room_id, start_at, end_at")
          .in("status", ["CONFIRMED", "CHECKED_IN", "CHECKED_OUT"])
          .gt("end_at", from.toISOString())
          .lte("start_at", to.toISOString())
          .order("id");

        if (query.property_id) {
          occupancyQuery = occupancyQuery.eq("property_id", query.property_id);
        }

        const { rows: occupancyBookings, error: occupancyError } =
          await readDashboardRows((start, end) =>
            occupancyQuery.range(start, end),
          );
        if (occupancyError) {
          return reply.code(500).send({ success: false, message: occupancyError.message });
        }
        occupancyPercent = roomOccupancyPercent(
          activeRoomIds,
          occupancyBookings,
          from.getTime(),
          to.getTime() + 1,
        );
      }

      /*
       * =========================
       * PAYMENTS
       * =========================
       */

      let paymentsQuery = supabaseAdmin
        .from("payments")
        .select("id, amount, status, currency, booking_id")
        .gte("created_at", from.toISOString())
        .lte("created_at", to.toISOString());

      const { data: payments, error: paymentsError } = await paymentsQuery;

      if (paymentsError) {
        return reply.code(500).send({
          success: false,
          message: paymentsError.message,
        });
      }

      const paymentRows = payments ?? [];

      const paymentStats = {
        total: paymentRows.length,
        pending: 0,
        processing: 0,
        success: 0,
        failed: 0,
        refunded: 0,
        success_amount: 0,
        refunded_amount: 0,
      };

      for (const payment of paymentRows) {
        const amount = Number(payment.amount ?? 0);

        switch (payment.status) {
          case "PENDING":
            paymentStats.pending++;
            break;

          case "PROCESSING":
            paymentStats.processing++;
            break;

          case "SUCCESS":
            paymentStats.success++;
            paymentStats.success_amount += amount;
            break;

          case "FAILED":
            paymentStats.failed++;
            break;

          case "REFUNDED":
            paymentStats.refunded++;
            paymentStats.refunded_amount += amount;
            break;
        }
      }

      /*
       * =========================
       * RESPONSE
       * =========================
       */

      return reply.send({
        success: true,

        period: {
          from: from.toISOString(),
          to: to.toISOString(),
        },

        filters: {
          property_id: query.property_id ?? null,
        },

        bookings: bookingStats,

        revenue: {
          booking_revenue: revenue,
          paid_revenue: paidRevenue,
          partial_revenue: partialRevenue,
          currency: "VND",
        },

        properties: propertyStats,

        rooms: roomStats,
        room_occupancy_percent: occupancyPercent,

        payments: paymentStats,
      });
    },
  );
}
