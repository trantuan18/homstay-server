create table if not exists public.pricing_plan_store (
  id smallint primary key check (id = 1),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  revision uuid not null
);

alter table public.pricing_plan_store enable row level security;
revoke all on public.pricing_plan_store from anon, authenticated;
grant select, insert, update on public.pricing_plan_store to service_role;

-- Restore the latest valid legacy backup where one exists. Keep newer saved data on reruns.
insert into public.pricing_plan_store (id, snapshot, revision)
select 1, new_value::jsonb, gen_random_uuid()
from public.audit_logs
where action::text = 'PRICING_STORE_SYNC'
  and entity_type::text = 'PRICING_STORE'
  and jsonb_typeof(new_value::jsonb -> 'plans') = 'array'
  and jsonb_typeof(new_value::jsonb -> 'property_mappings') = 'object'
order by created_at desc
limit 1
on conflict (id) do nothing;
