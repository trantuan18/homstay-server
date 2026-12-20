import { z } from "zod";

export const voucherSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("PERCENT"), value: z.number().positive().max(100).multipleOf(0.01) }),
  z.object({ type: z.literal("FIXED"), value: z.number().int().positive().max(9_999_999_999) }),
]);

export function applyVoucher<T extends { total: number; discount: number }>(
  price: T, voucher: z.infer<typeof voucherSchema>,
) {
  const totalCents = Math.round(price.total * 100);
  const requested = voucher.type === "PERCENT"
    ? Number((BigInt(totalCents) * BigInt(Math.round(voucher.value * 100)) + 500_000n) / 1_000_000n) * 100
    : voucher.value * 100;
  const reduction = Math.min(totalCents, requested);
  return {
    ...price,
    voucher_type: voucher.type,
    voucher_value: voucher.value,
    voucher_amount: reduction / 100,
    discount: (Math.round(price.discount * 100) + reduction) / 100,
    total: (totalCents - reduction) / 100,
  };
}
