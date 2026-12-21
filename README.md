# Homestay Server

Backend foundation for the homestay booking project.

## Requirements

- Node.js 20+ recommended
- npm
- A Supabase project

## Setup

1. Copy `.env.example` to `.env`
2. Fill in:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
3. Install dependencies:

```bash
npm install
```

4. Start development server:

```bash
npm run dev
```

5. Test:

```text
http://localhost:3000/health
```

Expected:

```json
{
  "success": true,
  "service": "homestay-server",
  "timestamp": "..."
}
```

## Important

Never commit `.env` or expose `SUPABASE_SERVICE_ROLE_KEY` to the frontend.

## Production and development databases

- Local development uses `.env` with a DEV Supabase URL and DEV keys. The default API is local Supabase. The server rejects the production project in development mode.
- Before pushing a release, verify that Render has `DATABASE_ENV=production`, the production `SUPABASE_URL`, and keys issued by that same project. Verify that the Vercel Production scope has `VITE_API_URL=https://homstay-server.onrender.com`. Vercel Preview can point at a dedicated DEV API. The Render startup and Vercel build checks reject a conflicting URL.
- Apply `migrations/20261222_booking_edit_checkout.sql` to DEV first and to production before publishing the server that reads the new fields. Apply the earlier migrations in order when bootstrapping a blank schema.

### Scheduled production-to-DEV refresh

1. Create a separate Supabase project. Use a schema-only logical export of the application from production to initialize the DEV schema. Review any triggers, webhooks and scheduled jobs before enabling DEV. Configure DEV Auth and create a dedicated test profile in the DEV Auth dashboard.
2. In the backend repository, create the GitHub Actions environment `database-refresh`. Store session-pooler or direct connection URLs as `PROD_SYNC_DATABASE_URL` and `DEV_SYNC_DATABASE_URL`. Give the production account select access only to the columns listed in `scripts/sync-dev-database.mjs`, with select-only RLS policies where applicable. The DEV account needs select access to the fixture profile and select, insert and update on the refreshed tables. Use percent encoding for special characters in credentials. Supply connection URLs without a query string. The job enforces verified TLS and separate project references.
3. Set `DEV_SUPABASE_REF` and `DEV_FIXTURE_USER_ID` in that GitHub environment, and set the **repository variable** `DEV_DATABASE_SYNC_ENABLED` to `true`. Run **Refresh development database** manually once before relying on the schedule. It then runs daily at 03:00 Vietnam time.

The refresh upserts properties, rooms, blocked times, room pricing rules, available pricing-plan snapshots and booking fixtures in one DEV transaction. Shared IDs receive updated production data and records created only in DEV are retained. It omits credentials, live payments, customer contact details and free-text booking notes. Imported bookings are assigned to the DEV test profile. Rows deleted at the source are retained in DEV. If a DEV booking conflicts with a copied production slot, the transaction rolls back so the conflict can be resolved in DEV.

# homstay-server
### Persistent pricing plans

1. Apply `migrations/20261220_pricing_plan_store.sql` to the Supabase project used by the backend.
2. Set `PRICING_STORE_BACKEND=supabase` in the backend environment and restart the service.

The migration restores the latest valid legacy pricing snapshot if one exists. The service uses its local pricing file until the Supabase backend is enabled.
