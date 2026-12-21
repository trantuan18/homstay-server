alter table public.bookings
  add column checkout_surcharge numeric(12, 2) not null default 0
    check (checkout_surcharge >= 0 and trunc(checkout_surcharge) = checkout_surcharge),
  add column checkout_prepaid_credit numeric(12, 2) not null default 0 check (checkout_prepaid_credit >= 0);

do $migration$
begin
  if exists (select 1 from pg_roles where rolname = 'hnhomestay_sync_reader') then
    grant select (checkout_surcharge) on public.bookings to hnhomestay_sync_reader;
  end if;
end;
$migration$;

create function public.admin_edit_booking(p_id uuid, p_updated_at timestamptz, p_details jsonb, p_price jsonb)
returns public.bookings
language plpgsql
security invoker
set search_path = ''
as $$
declare
  booking public.bookings;
  details public.bookings;
  duration_minutes numeric;
  min_minutes integer;
  max_minutes integer;
begin
  select * into booking from public.bookings where id = p_id for update;
  if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
  if booking.updated_at is distinct from p_updated_at then raise exception 'BOOKING_CHANGED'; end if;
  details := jsonb_populate_record(null::public.bookings, p_details);

  if p_price is not null and p_price <> 'null'::jsonb then
    if booking.status not in ('PENDING', 'CONFIRMED') or booking.checkout_surcharge <> 0 or
      (booking.payment_status <> 'UNPAID' and (booking.total <> 0 or booking.voucher_type is null)) then
      raise exception 'BOOKING_PRICE_LOCKED';
    end if;
    if details.start_at is null or details.end_at is null or details.start_at >= details.end_at then
      raise exception 'INVALID_TIME_RANGE';
    end if;
    if details.guest_count is null or details.guest_count < 1 then raise exception 'INVALID_GUEST_COUNT'; end if;

    select r.property_id, p.minimum_booking_minutes, p.maximum_booking_minutes
      into booking.property_id, min_minutes, max_minutes
      from public.rooms r join public.properties p on p.id = r.property_id
      where r.id = details.room_id and r.status = 'AVAILABLE' and p.status = 'ACTIVE';
    if not found then raise exception 'ROOM_NOT_AVAILABLE'; end if;
    duration_minutes := extract(epoch from details.end_at - details.start_at) / 60;
    if duration_minutes < min_minutes then raise exception 'BOOKING_TOO_SHORT'; end if;
    if duration_minutes > max_minutes then raise exception 'BOOKING_TOO_LONG'; end if;
    if exists (select 1 from public.blocked_periods b where b.room_id = details.room_id
      and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(details.start_at, details.end_at, '[)')) then
      raise exception 'ROOM_BLOCKED';
    end if;
    if exists (select 1 from public.bookings b where b.room_id = details.room_id and b.id <> p_id
      and b.status in ('PENDING', 'CONFIRMED', 'CHECKED_IN')
      and tstzrange(b.start_at, b.end_at, '[)') && tstzrange(details.start_at, details.end_at, '[)')) then
      raise exception 'ROOM_BOOKED';
    end if;

    booking.room_id := details.room_id;
    booking.start_at := details.start_at;
    booking.end_at := details.end_at;
    booking.guest_count := details.guest_count;
    booking.subtotal := (p_price->>'subtotal')::numeric;
    booking.discount := (p_price->>'discount')::numeric;
    booking.tax := (p_price->>'tax')::numeric;
    booking.total := (p_price->>'total')::numeric;
    booking.voucher_type := p_price->>'voucher_type';
    booking.voucher_value := (p_price->>'voucher_value')::numeric;
    booking.voucher_amount := (p_price->>'voucher_amount')::numeric;
    booking.voucher_price_breakdown := null;
    booking.host_note := null;
    if booking.voucher_type is not null then booking.voucher_price_breakdown := p_price; end if;
    if booking.total = 0 and booking.voucher_type is not null then
      booking.payment_status := 'PAID';
    else
      booking.payment_status := 'UNPAID';
    end if;
  end if;

  update public.bookings set
    property_id = booking.property_id, room_id = booking.room_id,
    start_at = booking.start_at, end_at = booking.end_at, guest_count = booking.guest_count,
    guest_name = details.guest_name, guest_phone = details.guest_phone,
    guest_email = details.guest_email, notes = details.notes, host_note = booking.host_note,
    subtotal = booking.subtotal, discount = booking.discount, tax = booking.tax, total = booking.total,
    payment_status = booking.payment_status, voucher_type = booking.voucher_type,
    voucher_value = booking.voucher_value, voucher_amount = booking.voucher_amount,
    voucher_price_breakdown = booking.voucher_price_breakdown, updated_at = clock_timestamp()
  where id = p_id returning * into booking;
  return booking;
exception when exclusion_violation then
  raise exception 'ROOM_BOOKED';
end;
$$;

revoke all on function public.admin_edit_booking(uuid, timestamptz, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.admin_edit_booking(uuid, timestamptz, jsonb, jsonb) to service_role;

-- Serialize balance collection so that repeated requests cannot collect the same surcharge twice.
create function public.admin_collect_checkout_balance(
  p_id uuid, p_full boolean, p_amount numeric, p_provider text, p_transaction_id text
)
returns public.bookings
language plpgsql
security invoker
set search_path = ''
as $$
declare
  booking public.bookings;
  payment public.payments;
  remaining numeric;
  charge numeric;
begin
  select * into booking from public.bookings where id = p_id for update;
  if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
  if booking.checkout_surcharge <= 0 then raise exception 'CHECKOUT_SURCHARGE_REQUIRED'; end if;
  select booking.total - booking.checkout_prepaid_credit - coalesce(sum(amount), 0) into remaining
    from public.payments where booking_id = p_id and status = 'SUCCESS';

  if p_full and booking.payment_status = 'PAID' then return booking; end if;
  charge := case when p_full then remaining else p_amount end;
  if charge is null or charge <= 0 or charge > remaining or (not p_full and charge = remaining) then
    raise exception 'INVALID_CHECKOUT_PAYMENT_AMOUNT';
  end if;

  payment := jsonb_populate_record(null::public.payments, jsonb_build_object('provider', p_provider));
  insert into public.payments (booking_id, user_id, provider, transaction_id, amount, currency, status, paid_at)
    values (p_id, booking.user_id, payment.provider, p_transaction_id, charge, booking.currency, 'SUCCESS', clock_timestamp());
  if p_full then booking.payment_status := 'PAID'; else booking.payment_status := 'PARTIAL'; end if;
  update public.bookings set payment_status = booking.payment_status, updated_at = clock_timestamp()
    where id = p_id returning * into booking;
  return booking;
end;
$$;

revoke all on function public.admin_collect_checkout_balance(uuid, boolean, numeric, text, text) from public, anon, authenticated;
grant execute on function public.admin_collect_checkout_balance(uuid, boolean, numeric, text, text) to service_role;
