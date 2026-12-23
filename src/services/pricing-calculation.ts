import type { PricingPlan } from "./pricing-plan.service.js";

const dayMs = 86_400_000;
const hour = 60;
const propertyClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function localTime(date: Date) {
  const parts = Object.fromEntries(
    propertyClock.formatToParts(date).map(({ type, value }) => [type, Number(value)])
  );
  return {
    day: Date.UTC(parts.year, parts.month - 1, parts.day),
    minutes:
      parts.hour * hour + parts.minute + (parts.second + date.getUTCMilliseconds() / 1000) / 60,
  };
}

function clockMinutes(value: string, fallback: number) {
  const match = /^(\d\d?):([0-5]\d)(?::[0-5]\d)?$/.exec(value);
  return match && Number(match[1]) < 24
    ? Number(match[1]) * hour + Number(match[2])
    : fallback * hour;
}

const weekend = (day: number) => [0, 5, 6].includes(new Date(day).getUTCDay());

export class UnpricedStayError extends Error {
  constructor() {
    super("Không có giá áp dụng cho khung giờ này.");
  }
}

export function calculateRoomPrice(
  plan: PricingPlan,
  params: { startAt: Date; endAt: Date; guestCount?: number }
) {
  const { startAt, endAt, guestCount = 1 } = params;
  const durationMinutes = Math.max(15, Math.round((+endAt - +startAt) / 60_000));
  const start = localTime(startAt);
  const end = localTime(endAt);
  const nights = Math.max(0, (end.day - start.day) / dayMs);
  const combosEnabled = plan.hourly_combos_enabled !== false;
  const actualMinutes = (+endAt - +startAt) / 60_000;
  const endMinute = nights * 24 * hour + end.minutes;
  const hourlyCombo = combosEnabled ? plan.hourly_combos
    ?.filter((combo) => {
      const from = clockMinutes(combo.start_time, 0);
      const until = clockMinutes(combo.end_time, 0);
      if (actualMinutes < combo.hours * hour) return false;
      const windowEnd = until > from ? until : until + 24 * hour;
      return (start.minutes >= from && endMinute <= windowEnd) ||
        (until < from && endMinute <= until);
    })
    .sort((a, b) => b.hours - a.hours)[0] : undefined;
  const useLegacyCombos = combosEnabled && plan.hourly_combos === undefined;
  const dailyIn = clockMinutes(plan.daily_check_in, 14);
  const dailyOut = clockMinutes(plan.daily_check_out, 11);
  const overnightIn = clockMinutes(plan.overnight_check_in, 22);
  const overnightOut = clockMinutes(plan.overnight_check_out, 9);
  const overnightStart = start.minutes >= overnightIn || start.minutes <= 3 * hour;
  const useOvernight = nights > 0 && overnightStart;
  const useDaily =
    nights > 0 &&
    !useOvernight &&
    (start.minutes >= dailyIn - 2 * hour || nights > 1 || durationMinutes >= 20 * hour);
  const nightsCount = useOvernight || useDaily ? nights : 0;
  const nextRate = plan.hourly_next_price ?? 69000;
  const daytimeRate = plan.combo_8h_price ?? 479000;
  const sixHourRate = plan.combo_6h_price ?? 416000;
  let baseSubtotal = 0;
  let stayType: "HOURLY" | "OVERNIGHT" | "DAILY" | "MULTI_DAY" = "HOURLY";
  const parts: string[] = [];

  const addExtraHours = (minutes: number, label: string, rate = nextRate) => {
    if (minutes <= 0) return;
    const hours = Math.ceil(minutes / hour);
    baseSubtotal += hours * rate;
    parts.push(`${hours}h ${label}`);
  };
  const addDaytimeCombo = () => {
    baseSubtotal += daytimeRate;
    parts.push("combo ban ngày");
    addExtraHours(end.minutes - 19 * hour, "lẻ");
  };

  if (hourlyCombo) {
    baseSubtotal = hourlyCombo.price;
    parts.push(`combo ${hourlyCombo.hours}h`);
    addExtraHours(actualMinutes - hourlyCombo.hours * hour, "lẻ", hourlyCombo.next_hour_price);
  } else if (nightsCount) {
    stayType = nightsCount > 1 ? "MULTI_DAY" : useOvernight ? "OVERNIGHT" : "DAILY";
    if (useOvernight) {
      baseSubtotal += weekend(start.day)
        ? (plan.overnight_weekend_price ?? 509000)
        : (plan.overnight_weekday_price ?? 409000);
      parts.push("qua đêm");
    }
    const dailyNights = nightsCount - Number(useOvernight);
    for (let day = Number(useOvernight); day < nightsCount; day++) {
      baseSubtotal += weekend(start.day + day * dayMs)
        ? (plan.daily_weekend_price ?? 699000)
        : (plan.daily_weekday_price ?? 609000);
    }
    if (dailyNights) parts.push(`${dailyNights} ngày`);
    if (useDaily) addExtraHours(dailyIn - start.minutes, "sớm");

    const overnightOnly = useOvernight && nightsCount === 1;
    const late = end.minutes - (overnightOnly ? overnightOut : dailyOut);
    if (late > (overnightOnly ? 3 : 4) * hour) addDaytimeCombo();
    else addExtraHours(late, overnightOnly ? "lẻ" : "muộn");
  } else {
    const hours = durationMinutes / hour;
    if (
      useLegacyCombos &&
      !nights &&
      start.minutes >= 13 * hour &&
      end.minutes <= 21 * hour &&
      hours >= 5.5 &&
      hours <= 8.5
    ) {
      baseSubtotal = sixHourRate;
      parts.push("combo 6h");
      addExtraHours(durationMinutes - 6 * hour, "lẻ");
    } else if (
      useLegacyCombos &&
      !nights &&
      start.minutes >= 10 * hour &&
      start.minutes <= 14 * hour &&
      hours >= 5 &&
      (end.minutes >= 19 * hour || hours >= 8)
    ) {
      addDaytimeCombo();
    } else if (useLegacyCombos && !nights && start.minutes === 10 * hour && hours === 5) {
      baseSubtotal = sixHourRate;
      parts.push("combo 6h");
      addExtraHours(hour, "lẻ");
    } else if (useLegacyCombos && hours >= 3.5 && hours <= 4.5) {
      baseSubtotal = plan.combo_4h_price ?? 359000;
      parts.push("combo 4h");
    } else {
      if (plan.hourly_fallback_enabled === false) throw new UnpricedStayError();
      const firstHours = plan.hourly_first_hours || 2;
      baseSubtotal = plan.hourly_first_price ?? 259000;
      parts.push(hours <= firstHours ? "giờ lẻ" : `${firstHours}h đầu`);
      addExtraHours(durationMinutes - firstHours * hour, "lẻ");
    }
  }

  const flexibleRatePercent = Number(plan.flexible_rate_percent || 0);
  const adjustment = Math.round((baseSubtotal * flexibleRatePercent) / 100);
  const subtotal = Math.max(0, baseSubtotal + adjustment);
  const standardGuests = plan.standard_guest_count ?? 2;
  const extraGuests = Math.max(0, guestCount - standardGuests);
  const guestRate = plan.extra_guest_fee ?? 100000;
  const chargedNights = hourlyCombo ? 0 : nightsCount;
  const extraGuestFee = extraGuests * guestRate * Math.max(1, chargedNights);
  const rateLabel = flexibleRatePercent
    ? ` (${flexibleRatePercent > 0 ? "+" : ""}${flexibleRatePercent}%)`
    : "";
  return {
    subtotal,
    room_price: subtotal,
    base_subtotal: baseSubtotal,
    stay_type: stayType,
    nights_count: chargedNights,
    duration_hours: Math.round(durationMinutes / 6) / 10,
    duration_minutes: durationMinutes,
    flexible_rate_percent: flexibleRatePercent,
    flexible_rate_adjustment: adjustment,
    standard_guest_count: standardGuests,
    extra_guest_count: extraGuests,
    extra_guest_fee: extraGuestFee,
    extra_guest_unit_price: guestRate,
    holiday_surcharge: 0,
    discount: 0,
    tax: 0,
    total: subtotal + extraGuestFee,
    pricing_rule_name: `${plan.name} — ${parts.join(" + ")}${rateLabel}`,
    currency: "VND",
  };
}
