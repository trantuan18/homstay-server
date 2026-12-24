import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isLocalDev = process.env.npm_lifecycle_event === 'dev';
const envFile = isLocalDev ? '.env.dev' : '.env';
const loaded = dotenv.config({
  path: path.resolve(__dirname, '../..', envFile),
  override: isLocalDev,
});

if (isLocalDev) {
  if (loaded.error) throw new Error('Không đọc được .env.dev cho npm run dev');
  const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const missing = required.filter(key => !loaded.parsed?.[key]?.trim());
  if (missing.length > 0) throw new Error(`.env.dev thiếu ${missing.join(', ')}`);
}

const envSchema = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_ENV: z.enum(['development', 'production']).default('development'),
  SUPABASE_URL: z.string().url().default("http://localhost:54321"),
  SUPABASE_ANON_KEY: z.string().min(1).default("default-anon-key"),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).default("default-service-key"),
});

export const env = envSchema.parse(process.env);

if (isLocalDev) {
  const backendKey = env.SUPABASE_SERVICE_ROLE_KEY;
  let legacyRole: unknown;
  const jwtParts = backendKey.split('.');
  if (jwtParts.length === 3) {
    try {
      legacyRole = JSON.parse(Buffer.from(jwtParts[1], 'base64url').toString('utf8')).role;
    } catch {
      legacyRole = undefined;
    }
  }
  // Inspect the configured key format only; Supabase authenticates it when used.
  if (backendKey === env.SUPABASE_ANON_KEY ||
      (!backendKey.startsWith('sb_secret_') && legacyRole !== 'service_role')) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY trong .env.dev phải là Secret key hoặc service_role của Supabase Dev, không dùng khóa anon.');
  }
}

const productionHost = 'rreoiisoidfmpkzsrglw.supabase.co';
const databaseUrl = new URL(env.SUPABASE_URL);
const onProduction = !isLocalDev && (['homestay-server', 'homstay-server'].includes(process.env.RENDER_SERVICE_NAME ?? '') ||
  env.DATABASE_ENV === 'production');
const usesProduction = databaseUrl.hostname === productionHost || databaseUrl.hostname === `db.${productionHost}`;
if (onProduction ? !usesProduction || databaseUrl.protocol !== 'https:' : usesProduction) {
  throw new Error('SUPABASE_URL does not match the configured database environment');
}
if (onProduction && (env.SUPABASE_ANON_KEY === 'default-anon-key' || env.SUPABASE_SERVICE_ROLE_KEY === 'default-service-key')) {
  throw new Error('Production Supabase keys are required');
}
