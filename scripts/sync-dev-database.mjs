import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const productionRef = "rreoiisoidfmpkzsrglw";
const { PROD_DATABASE_URL, DEV_DATABASE_URL, DEV_SUPABASE_REF, DEV_FIXTURE_USER_ID } = process.env;

function connection(value, expectedRef, label) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`${label} connection is missing or invalid`); }
  const direct = url.hostname === `db.${expectedRef}.supabase.co`;
  const pooler = url.hostname.endsWith(".pooler.supabase.com") && url.username.endsWith(`.${expectedRef}`);
  if (!expectedRef || !["postgresql:", "postgres:"].includes(url.protocol) || !url.password ||
    url.pathname !== "/postgres" || url.search || !(direct || pooler) || (pooler && url.port !== "5432")) {
    throw new Error(`${label} must be the direct or session-pooler connection for its configured Supabase project`);
  }
  return url;
}

function psql(url, sql, label) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG|^PROD_DATABASE_URL$|^DEV_DATABASE_URL$/i.test(key)));
  const result = spawnSync("psql", ["-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1"], {
    input: sql, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 180_000,
    env: {
      ...env,
      PGHOST: url.hostname,
      PGPORT: url.port || "5432",
      PGDATABASE: url.pathname.slice(1),
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGSSLMODE: "verify-full",
      PGSSLROOTCERT: fileURLToPath(new URL("./supabase-ca.crt", import.meta.url)),
      PGCONNECT_TIMEOUT: "15",
    },
  });
  if (result.status !== 0) {
    const code = result.stderr?.match(/(?:ERROR|FATAL):\s+([A-Z0-9]{5}):/)?.[1];
    const sourceError = label === "Read-only production export"
      ? result.stderr?.trim().split(/\r?\n/).slice(0, 2).join(" ")
        .replaceAll(decodeURIComponent(url.password), "[redacted]").slice(0, 450)
      : undefined;
    const detail = code ? `SQLSTATE ${code}` : (sourceError || result.error?.code || `exit ${result.status}`);
    throw new Error(`${label} failed${detail ? ` (${detail})` : ""}`);
  }
  return result.stdout.trim();
}

// Only these application fields cross environments. All imported identities use one DEV-only profile.
const tables = {
  properties: {
    columns: "id name slug city country timezone booking_interval_minutes minimum_booking_minutes maximum_booking_minutes cancellation_deadline_hours cancellation_fee_percent check_in_time check_out_time status created_at updated_at",
    replacements: { owner_id: "fixture" },
  },
  rooms: {
    columns: "id property_id name slug capacity base_hourly_price base_daily_price status created_at updated_at",
  },
  blocked_periods: {
    columns: "id room_id start_at end_at",
    replacements: { created_by: "fixture", reason: "null" },
  },
  pricing_rules: {
    columns: "id room_id rule_name day_of_week start_time end_time min_duration_minutes max_duration_minutes price priority active created_at",
  },
  pricing_plan_store: { columns: "id snapshot revision" },
  bookings: {
    columns: "id booking_code property_id room_id start_at end_at guest_count subtotal discount tax total currency status payment_status expires_at created_at updated_at cancelled_at voucher_type voucher_value voucher_amount voucher_price_breakdown checkout_surcharge",
    replacements: { user_id: "fixture", guest_name: "'Khách kiểm thử'", guest_phone: "null", guest_email: "null", notes: "null", host_note: "null", customer_note: "null", cancelled_reason: "null", checkout_prepaid_credit: "0" },
  },
};

function main() {
  if (!/^[a-z]{20}$/.test(DEV_SUPABASE_REF ?? "") || DEV_SUPABASE_REF === productionRef) {
    throw new Error("DEV_SUPABASE_REF must identify a separate Supabase project");
  }
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(DEV_FIXTURE_USER_ID ?? "")) {
    throw new Error("DEV_FIXTURE_USER_ID must be the UUID of a fixture profile in DEV");
  }
  const source = connection(PROD_DATABASE_URL, productionRef, "Production source");
  const target = connection(DEV_DATABASE_URL, DEV_SUPABASE_REF, "Development destination");
  const fixture = `'${DEV_FIXTURE_USER_ID}'::uuid`;
  const sourceTables = Object.entries(tables).filter(([table]) => table !== "pricing_plan_store");
  const exportQueries = sourceTables.map(([table, { columns }]) => {
    const projection = columns.split(" ").map((column) =>
      column === "checkout_surcharge" ? ":checkout_surcharge as checkout_surcharge" : column);
    return `'${table}', (select coalesce(jsonb_agg(to_jsonb(rows)), '[]'::jsonb) from (select ${projection.join(", ")} from public.${table}) rows)`;
  });
  const data = psql(source, `\set VERBOSITY verbose
    begin isolation level repeatable read read only;
    set local statement_timeout = '120s';
    select case when exists (select 1 from pg_attribute where attrelid = 'public.bookings'::regclass
        and attname = 'checkout_surcharge' and not attisdropped
        and has_column_privilege(attrelid, attnum, 'SELECT')) then 'checkout_surcharge' else '0' end as checkout_surcharge,
      coalesce(has_table_privilege(to_regclass('public.pricing_plan_store'), 'SELECT'), false) as has_pricing_plan_store
    \\gset
    select jsonb_build_object(${exportQueries.join(",\n")});
    \\if :has_pricing_plan_store
      select coalesce(jsonb_agg(to_jsonb(rows)), '[]'::jsonb) from
        (select id, snapshot, revision from public.pricing_plan_store) rows;
    \\else
      select '[]'::jsonb;
    \\endif
    commit;
  `, "Read-only production export");
  const [mainExport, pricingExport] = data.split(/\r?\n/);
  const rows = { ...JSON.parse(mainExport), pricing_plan_store: JSON.parse(pricingExport) };
  if (!Object.keys(tables).every((table) => Array.isArray(rows[table]))) throw new Error("Invalid source export");

  const upserts = Object.entries(tables).map(([table, { columns, replacements = {} }]) => {
    const sourceColumns = columns.split(" ");
    const allColumns = [...sourceColumns, ...Object.keys(replacements)];
    const importValues = [...sourceColumns.map((column) => `r.${column}`), ...Object.values(replacements).map((value) => value === "fixture" ? fixture : value)];
    const updateValues = allColumns.filter((column) => column !== "id").map((column) => `${column} = excluded.${column}`);
    return `insert into public.${table} (${allColumns.join(", ")})
      select ${importValues.join(", ")}
      from jsonb_populate_recordset(null::public.${table},
        pg_catalog.convert_from(pg_catalog.decode('${Buffer.from(JSON.stringify(rows[table])).toString("base64")}', 'base64'), 'UTF8')::jsonb) r
      on conflict (id) do update set ${updateValues.join(", ")};`;
  });
  psql(target, `\set VERBOSITY verbose
    begin;
    set local statement_timeout = '120s';
    select pg_advisory_xact_lock(42672104);
    do $$ begin
      if not exists (select 1 from public.profiles where id = ${fixture}) then
        raise exception 'DEV_FIXTURE_PROFILE_REQUIRED';
      end if;
    end $$;
    ${upserts.join("\n")}
    commit;
  `, "Transactional development import");
  console.log(Object.keys(tables).map((table) => `${table}=${rows[table].length}`).join(" "));
}

try {
  main();
} catch (error) {
  console.error(error instanceof SyntaxError ? "Could not decode the production export" : error.message);
  process.exitCode = 1;
}
