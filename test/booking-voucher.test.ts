import assert from "node:assert/strict";
import { test } from "node:test";
import { applyVoucher, voucherSchema } from "../src/services/booking-voucher.js";

test("percentage vouchers use the full quoted total and keep existing discounts", () => {
  const quote = applyVoucher({ total: 609000, discount: 10000, subtotal: 619000 }, { type: "PERCENT", value: 12.5 });
  assert.equal(quote.subtotal, 619000);
  assert.equal(quote.voucher_amount, 76125);
  assert.equal(quote.discount, 86125);
  assert.equal(quote.total, 532875);
  assert.equal(applyVoucher({ total: 505, discount: 0 }, { type: "PERCENT", value: 10 }).voucher_amount, 51);
});

test("fixed discounts apply the requested amount up to the payable total", () => {
  const price = { total: 609000, discount: 0 };
  assert.equal(applyVoucher(price, { type: "FIXED", value: 100000 }).total, 509000);
  const covered = applyVoucher(price, { type: "FIXED", value: 1000000 });
  assert.equal(covered.voucher_value, 1000000);
  assert.equal(covered.voucher_amount, 609000);
  assert.equal(covered.total, 0);
});

test("rejects invalid amounts and percentages", () => {
  for (const payload of [
    { type: "PERCENT", value: 101 }, { type: "PERCENT", value: 1.001 },
    { type: "FIXED", value: 0 }, { type: "FIXED", value: -50 },
    { type: "FIXED", value: 10.5 }, { type: "FIXED", value: "1000" },
  ]) assert.equal(voucherSchema.safeParse(payload).success, false);
});
