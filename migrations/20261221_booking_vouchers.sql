alter table public.bookings
  add column voucher_type text,
  add column voucher_value numeric(12, 2),
  add column voucher_amount numeric(12, 2),
  add column voucher_price_breakdown jsonb,
  add constraint booking_voucher_valid check (
    (voucher_type is null and voucher_value is null and voucher_amount is null and voucher_price_breakdown is null)
    or (
      voucher_type is not null and voucher_value is not null and voucher_amount is not null
      and voucher_price_breakdown is not null and jsonb_typeof(voucher_price_breakdown) = 'object'
      and ((voucher_type = 'PERCENT' and voucher_value > 0 and voucher_value <= 100)
        or (voucher_type = 'FIXED' and voucher_value > 0 and voucher_value = trunc(voucher_value)))
      and voucher_amount >= 0
    )
  );

-- This RPC accepts server-calculated pricing and is callable only by the backend.
create function public.admin_create_booking_with_voucher(
  p_actor_id uuid, p_user_id uuid, p_room_id uuid, p_start_at timestamptz, p_end_at timestamptz,
  p_guest_count integer, p_guest_name text, p_guest_phone text, p_guest_email text, p_notes text,
  p_voucher_type text, p_voucher_value numeric, p_price jsonb
)
returns public.bookings
language plpgsql
security invoker
set search_path = ''
as $$
declare
  booking public.bookings;
  property_id uuid;
  min_minutes integer;
  max_minutes integer;
  duration_minutes numeric;
  price_subtotal numeric := (p_price->>'subtotal')::numeric;
  price_tax numeric := (p_price->>'tax')::numeric;
  base_discount numeric := (p_price->>'discount')::numeric;
  before_voucher numeric := (p_price->>'total')::numeric;
  voucher_amount numeric;
  payable numeric;
begin
  if not exists (select 1 from public.user_roles where user_id = p_actor_id and role in ('ADMIN', 'SUPER_ADMIN')) then
    raise exception 'ADMIN_REQUIRED';
  end if;
  if p_user_id is null or not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'USER_NOT_FOUND';
  end if;
  if p_start_at is null or p_end_at is null or p_start_at >= p_end_at then
    raise exception 'INVALID_TIME_RANGE';
  end if;
  if p_guest_count is null or p_guest_count <= 0 then raise exception 'INVALID_GUEST_COUNT'; end if;
  if p_voucher_type is null or p_voucher_value is null or not (
    (p_voucher_type = 'PERCENT' and p_voucher_value > 0 and p_voucher_value <= 100 and round(p_voucher_value, 2) = p_voucher_value)
    or (p_voucher_type = 'FIXED' and p_voucher_value > 0 and p_voucher_value < 10000000000 and trunc(p_voucher_value) = p_voucher_value)
  ) then raise exception 'INVALID_VOUCHER'; end if;
  if not coalesce(before_voucher between 0 and 9999999999.99 and
    price_subtotal between 0 and 9999999999.99 and price_tax between 0 and 9999999999.99 and
    base_discount between 0 and 9999999999.99, false) then raise exception 'INVALID_BOOKING_PRICE'; end if;

  select r.property_id, p.minimum_booking_minutes, p.maximum_booking_minutes
    into property_id, min_minutes, max_minutes
    from public.rooms r join public.properties p on p.id = r.property_id
    where r.id = p_room_id and r.status = 'AVAILABLE' and p.status = 'ACTIVE';
  if not found then raise exception 'ROOM_NOT_AVAILABLE'; end if;
  duration_minutes := extract(epoch from p_end_at - p_start_at) / 60;
  if duration_minutes < min_minutes then raise exception 'BOOKING_TOO_SHORT'; end if;
  if duration_minutes > max_minutes then raise exception 'BOOKING_TOO_LONG'; end if;
  if exists (select 1 from public.blocked_periods b where b.room_id = p_room_id
    and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(p_start_at, p_end_at, '[)')) then
    raise exception 'ROOM_BLOCKED';
  end if;

  voucher_amount := least(before_voucher, case when p_voucher_type = 'PERCENT'
    then round(before_voucher * p_voucher_value / 100) else p_voucher_value end);
  payable := before_voucher - voucher_amount;

  insert into public.bookings (
    booking_code, user_id, property_id, room_id, start_at, end_at, guest_count,
    guest_name, guest_phone, guest_email, subtotal, discount, tax, total, currency,
    status, payment_status, expires_at, notes, voucher_type, voucher_value, voucher_amount, voucher_price_breakdown
  ) values (
    'BK-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
    p_user_id, property_id, p_room_id, p_start_at, p_end_at, p_guest_count, p_guest_name, p_guest_phone,
    p_guest_email, price_subtotal, base_discount + voucher_amount, price_tax, payable, 'VND',
    'PENDING', case when payable = 0 then 'PAID' else 'UNPAID' end, null, p_notes, p_voucher_type, p_voucher_value,
    voucher_amount, p_price || jsonb_build_object('discount', base_discount + voucher_amount, 'total', payable)
  ) returning * into booking;
  return booking;
exception when exclusion_violation then
  raise exception 'ROOM_BOOKED';
end;
$$;

revoke all on function public.admin_create_booking_with_voucher(uuid, uuid, uuid, timestamptz, timestamptz, integer, text, text, text, text, text, numeric, jsonb) from public, anon, authenticated;
grant execute on function public.admin_create_booking_with_voucher(uuid, uuid, uuid, timestamptz, timestamptz, integer, text, text, text, text, text, numeric, jsonb) to service_role;
