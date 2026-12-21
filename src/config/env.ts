import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_ENV: z.enum(['development', 'production']).default('development'),
  SUPABASE_URL: z.string().url().default("http://localhost:54321"),
  SUPABASE_ANON_KEY: z.string().min(1).default("default-anon-key"),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).default("default-service-key"),
});

export const env = envSchema.parse(process.env);

const productionHost = 'rreoiisoidfmpkzsrglw.supabase.co';
const databaseUrl = new URL(env.SUPABASE_URL);
const onProduction = ['homestay-server', 'homstay-server'].includes(process.env.RENDER_SERVICE_NAME ?? '') ||
  env.DATABASE_ENV === 'production';
const usesProduction = databaseUrl.hostname === productionHost || databaseUrl.hostname === `db.${productionHost}`;
if (onProduction ? !usesProduction || databaseUrl.protocol !== 'https:' : usesProduction) {
  throw new Error('SUPABASE_URL does not match the configured database environment');
}
if (onProduction && (env.SUPABASE_ANON_KEY === 'default-anon-key' || env.SUPABASE_SERVICE_ROLE_KEY === 'default-service-key')) {
  throw new Error('Production Supabase keys are required');
}
