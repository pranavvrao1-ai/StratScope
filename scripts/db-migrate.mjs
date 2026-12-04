// Applies supabase/migrations/*.sql and then supabase/seed.sql to the database,
// each exactly once, and promotes bootstrap administrators.
//
// Runs before `next build` (see package.json). It only touches the database when
// a connection string is present AND either Vercel is building Production or
// RUN_DB_MIGRATIONS=true is set, so local builds, CI and preview builds of
// feature branches never change the production database.
//
// Connection string: POSTGRES_URL_NON_POOLING (set by the Vercel ↔ Supabase
// integration) or DATABASE_URL. Use a direct/session connection, not the
// transaction pooler, because migrations use transactions and advisory locks.
//
// Applied files are recorded in app_private.schema_migrations (a schema that the
// Supabase REST API does not expose). The seed is recorded too, so content you
// later delete in the admin panel is never re-inserted.
//
// BOOTSTRAP_ADMIN_EMAILS (comma-separated, optional): accounts with these emails
// get the admin role, but only once the email address has been confirmed.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(root, "supabase", "migrations");
const seedFile = path.join(root, "supabase", "seed.sql");
const INITIAL = "20261113000000_initial_schema.sql";
const LOCK_KEY = 4_815_162_342; // arbitrary, constant advisory-lock id

const log = (msg) => console.log(`[db-migrate] ${msg}`);

const url = process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL;
const enabled = process.env.RUN_DB_MIGRATIONS === "true" || process.env.VERCEL_ENV === "production";

if (!url) {
  log("No database URL set; skipping (seed/preview mode).");
  process.exit(0);
}
if (!enabled) {
  log(`Skipping: VERCEL_ENV=${process.env.VERCEL_ENV ?? "unset"}. Set RUN_DB_MIGRATIONS=true to force.`);
  process.exit(0);
}

// Supabase serves a certificate chain Node does not trust by default; keep TLS
// on but do not verify the chain. `sslmode` in the URL would override this, so it
// is removed; `sslmode=disable` (a local Postgres) turns TLS off instead.
const noTls = /[?&]sslmode=disable\b/.test(url);
const connectionString = url.replace(/([?&])sslmode=[^&]*&?/, "$1").replace(/[?&]$/, "");
const client = new pg.Client({ connectionString, ssl: noTls ? false : { rejectUnauthorized: false } });

async function main() {
  await client.connect();
  await client.query("select pg_advisory_lock($1)", [LOCK_KEY]);
  try {
    await client.query(`
      create schema if not exists app_private;
      revoke all on schema app_private from public;
      create table if not exists app_private.schema_migrations (
        name text primary key,
        applied_at timestamptz not null default now()
      );`);

    const applied = new Set(
      (await client.query("select name from app_private.schema_migrations")).rows.map((r) => r.name),
    );

    // Adopt a database where the SQL was already run by hand in the SQL editor.
    if (applied.size === 0) {
      const { rows } = await client.query("select to_regclass('public.articles') is not null as present");
      if (rows[0].present) {
        log("Schema already present (applied manually); recording initial migration and seed as applied.");
        for (const name of [INITIAL, "seed.sql"]) {
          await client.query("insert into app_private.schema_migrations (name) values ($1) on conflict do nothing", [name]);
          applied.add(name);
        }
      }
    }

    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();
    const steps = [...files.map((f) => ({ name: f, file: path.join(migrationsDir, f) })), { name: "seed.sql", file: seedFile }];

    for (const { name, file } of steps) {
      if (applied.has(name)) continue;
      // Each step runs in our own transaction, so drop a file's own begin/commit lines.
      const sql = (await readFile(file, "utf8")).replace(/^\s*(begin|commit)\s*;\s*$/gim, "");
      log(`Applying ${name} …`);
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query("insert into app_private.schema_migrations (name) values ($1)", [name]);
        await client.query("commit");
      } catch (err) {
        await client.query("rollback");
        throw new Error(`${name} failed: ${err.message}`);
      }
      log(`Applied ${name}.`);
    }

    const admins = (process.env.BOOTSTRAP_ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    if (admins.length) {
      const { rows } = await client.query(
        `update public.profiles p set role = 'admin'
           from auth.users u
          where u.id = p.id
            and lower(u.email) = any($1::text[])
            and u.email_confirmed_at is not null
            and p.role <> 'admin'
        returning p.email`,
        [admins],
      );
      log(rows.length ? `Promoted to admin: ${rows.map((r) => r.email).join(", ")}` : "No new confirmed admin accounts to promote.");
    }

    const counts = await client.query(
      "select (select count(*) from public.articles)::int articles, (select count(*) from public.categories)::int categories, (select count(*) from public.profiles where role = 'admin')::int admins",
    );
    log(`Database ready: ${JSON.stringify(counts.rows[0])}`);
  } finally {
    await client.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
    await client.end();
  }
}

main().catch((err) => {
  console.error(`[db-migrate] ERROR: ${err.message}`);
  process.exit(1);
});
