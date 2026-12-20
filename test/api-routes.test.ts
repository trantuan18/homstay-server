import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.js";

describe("API Routes Integration Tests", () => {
  it("allows cross-origin updates from the admin console", async () => {
    const app = await buildApp();
    try {
      const origin = "https://homestay-admin.vercel.app";
      const response = await app.inject({
        method: "OPTIONS",
        url: "/api/admin/bookings/00000000-0000-0000-0000-000000000001/cleaning-status",
        headers: {
          origin,
          "access-control-request-method": "PATCH",
          "access-control-request-headers": "authorization,content-type",
        },
      });

      assert.equal(response.statusCode, 204);
      assert.equal(response.headers["access-control-allow-origin"], origin);
      assert.match(String(response.headers["access-control-allow-methods"]), /\bPATCH\b/);
    } finally {
      await app.close();
    }
  });

  it("GET /health returns 200 with service information", async () => {
    const app = await buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/health",
    });

    assert.equal(response.statusCode, 200);
    const body = JSON.parse(response.body);
    assert.equal(body.success, true);
    assert.equal(body.service, "homestay-server");
    assert.ok(body.timestamp);
    await app.close();
  });

  it("GET /api/admin/pricing-plans requires authentication", async () => {
    const app = await buildApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/pricing-plans",
    });

    // Without Authorization header, authenticate middleware responds with 401
    assert.equal(response.statusCode, 401);
    await app.close();
  });

  it("POST /api/admin/pricing-plans requires authentication", async () => {
    const app = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/admin/pricing-plans",
      payload: { name: "Unauthorized Plan" },
    });

    assert.equal(response.statusCode, 401);
    await app.close();
  });
});
