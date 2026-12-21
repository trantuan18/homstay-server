# Production releases

Before pushing code that deploys to production, confirm the Render service is configured with `DATABASE_ENV=production`, the production Supabase URL in `render.yaml`, and keys issued by that same Supabase project. Apply required database migrations before publishing dependent server code. Keep local development pointed at DEV.
