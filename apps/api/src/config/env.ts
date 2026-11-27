/**
 * Validates required environment variables once at boot.
 * If something is missing the app refuses to start, and the log says exactly
 * which variable — far easier to diagnose than a failure on the first request.
 */
const REQUIRED = [
  'DATABASE_URL',
  'JWT_SECRET',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'STORAGE_BUCKET',
] as const;

export type Env = Record<(typeof REQUIRED)[number], string> & {
  PORT: number;
  NODE_ENV: string;
};

export function validateEnv(raw: Record<string, unknown>): Env {
  const missing = REQUIRED.filter(
    (k) => typeof raw[k] !== 'string' || (raw[k] as string).trim() === '',
  );
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
  if ((raw.JWT_SECRET as string).length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters');
  }
  return {
    ...(raw as Record<string, string>),
    PORT: Number(raw.PORT ?? 4000),
    NODE_ENV: (raw.NODE_ENV as string) ?? 'development',
  } as Env;
}
