import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().default(3000),
  SUPABASE_URL: z.string().url().default("http://localhost:54321"),
  SUPABASE_ANON_KEY: z.string().min(1).default("default-anon-key"),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).default("default-service-key"),
});

export const env = envSchema.parse(process.env);
