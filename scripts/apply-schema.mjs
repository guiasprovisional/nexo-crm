/**
 * Aplica el esquema inicial (docs/migrations/0000_init.sql) contra la base
 * indicada en DATABASE_URL. Se ejecuta una sola vez al preparar Supabase:
 *
 *   $env:DATABASE_URL="postgresql://..."; node scripts/apply-schema.mjs
 *
 * Es idempotente (todo usa IF NOT EXISTS), así que repetirlo no rompe datos.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import postgres from "postgres";

const here = dirname(fileURLToPath(import.meta.url));
const file = join(here, "..", "docs", "migrations", "0000_init.sql");
const sqlText = readFileSync(file, "utf8");
const url = process.env.DATABASE_URL;

if (!url) {
  console.error("Falta DATABASE_URL");
  process.exit(1);
}

const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 20 });

try {
  await sql.unsafe(sqlText);
  const tables = await sql`
    select count(*)::int as total
    from pg_tables
    where schemaname = 'public'
  `;
  console.log(`ESQUEMA_APLICADO tablas=${tables[0].total}`);
} catch (error) {
  console.error("ERROR_ESQUEMA", error.message);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
