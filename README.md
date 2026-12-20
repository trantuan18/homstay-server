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

# homstay-server
### Persistent pricing plans

1. Apply `migrations/20261220_pricing_plan_store.sql` to the Supabase project used by the backend.
2. Set `PRICING_STORE_BACKEND=supabase` in the backend environment and restart the service.

The migration restores the latest valid legacy pricing snapshot if one exists. The service uses its local pricing file until the Supabase backend is enabled.
