import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";

test("a persisted update is read back, including zero rates, and failed writes reject", async () => {
  let row: { id: number; snapshot: object; revision: string } | null = null;
  let rejectWrites = false;
  const server = createServer(async (request, reply) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    assert.equal(url.pathname, "/rest/v1/pricing_plan_store");
    reply.setHeader("Content-Type", "application/json");
    if (request.method === "GET") {
      reply.end(JSON.stringify(row ? [row] : []));
      return;
    }
    if (rejectWrites) {
      reply.writeHead(500);
      reply.end(JSON.stringify({ message: "Test storage unavailable" }));
      return;
    }
    if (request.method === "PATCH" && url.searchParams.get("revision") !== `eq.${row?.revision}`) {
      reply.end("[]");
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    row = { id: 1, ...JSON.parse(Buffer.concat(chunks).toString()) };
    reply.end('[{"id":1}]');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  process.env.SUPABASE_URL = `http://127.0.0.1:${address.port}`;
  process.env.SUPABASE_ANON_KEY = "test-anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service";
  process.env.PRICING_STORE_BACKEND = "supabase";

  try {
    const { pricingPlanService } = await import("../src/services/pricing-plan.service.js");
    const created = await pricingPlanService.create({
      name: "Test pricing",
      daily_weekday_price: 610000,
    });
    await pricingPlanService.update(created.id, {
      daily_weekday_price: 615000,
      extra_guest_fee: 0,
    });
    const updated = (await pricingPlanService.list()).find((plan) => plan.id === created.id);
    assert.equal(updated?.daily_weekday_price, 615000);
    assert.equal(updated?.extra_guest_fee, 0);

    rejectWrites = true;
    await assert.rejects(
      pricingPlanService.update(created.id, { daily_weekday_price: 700000 }),
      /Could not save pricing plans/
    );
    assert.equal((await pricingPlanService.getById(created.id))?.daily_weekday_price, 615000);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
