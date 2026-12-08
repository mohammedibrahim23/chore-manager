// Runs the real Supabase migrations inside PGlite (Postgres compiled to WASM)
// with a minimal stand-in for Supabase's auth schema and API roles.
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS = join(__dirname, '../../supabase/migrations');

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;

  create schema auth;
  grant usage on schema auth to anon, authenticated, service_role;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant execute on function auth.uid() to anon, authenticated, service_role;

  -- Supabase grants these by default on everything created in public.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

export async function createDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_STUB);
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    // pg_cron / pg_net / Vault only exist on a real Supabase project.
    if (f.includes('_scheduler')) continue;
    await db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }
  return db;
}

let n = 0;
export async function createUser(db: PGlite, label = 'user'): Promise<string> {
  n++;
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  await db.query('insert into auth.users (id, email) values ($1, $2)', [id, `${label}${n}@example.test`]);
  return id;
}

/** Run `fn` as a signed-in browser user (role `authenticated`, RLS enforced). */
export async function asUser<T>(db: PGlite, userId: string, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await tx.exec('set local role authenticated');
    return fn(tx);
  }) as Promise<T>;
}

/** Run `fn` as the Edge Function's service role. */
export async function asService<T>(db: PGlite, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec('set local role service_role');
    return fn(tx);
  }) as Promise<T>;
}

export async function one<T = Record<string, unknown>>(
  q: { query: PGlite['query'] }, sql: string, params: unknown[] = []): Promise<T> {
  const r = await q.query<T>(sql, params);
  return r.rows[0];
}
