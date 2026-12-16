-- ---------------------------------------------------------------------------
-- Nexo CRM · docs/rls-policies.sql
-- Row Level Security en modo DENY-ALL para las llaves públicas de Supabase.
--
-- Nexo no usa la API REST de Supabase (PostgREST): el servidor se conecta con
-- DATABASE_URL (rol propietario, que no está sujeto a RLS) y autoriza en la API
-- (src/lib/auth.ts y src/app/api/_lib/http.ts). La llave anon/publishable es
-- pública por diseño, así que anon y authenticated no deben ver ninguna tabla.
--
-- AVISO: una versión anterior de este archivo creaba la política
-- `nexo_read_only` y daba SELECT a anon/authenticated, lo que permitía leer
-- TODAS las tablas (hashes de contraseña y datos de canales incluidos) con la
-- llave pública. Este script la elimina. Si llegaste a ejecutar aquella versión,
-- además de ejecutar este archivo:
--   1. Cambia las contraseñas de todos los agentes.
--   2. Rota el token del bot de Telegram (@BotFather) y los de los demás canales.
--   3. Trata los datos de clientes como posiblemente expuestos.
--
-- Idempotente: se puede ejecutar varias veces. Vuelve a ejecutarlo después de
-- crear tablas nuevas. NO usa FORCE ROW LEVEL SECURITY, porque eso sí afectaría
-- al rol con el que Nexo escribe.
-- ---------------------------------------------------------------------------

-- 1) Elimina la política permisiva anterior, si se aplicó.
DO $$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT tablename FROM pg_policies
    WHERE schemaname = 'public' AND policyname = 'nexo_read_only'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS nexo_read_only ON public.%I', p.tablename);
  END LOOP;
END $$;

-- 2) RLS activo en todas las tablas del esquema public. Sin políticas, los roles
--    públicos no ven ninguna fila.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- 3) Retira todos los privilegios (incluido el SELECT que se concedió antes) y
--    los privilegios por defecto de las tablas que se creen en el futuro. En un
--    Postgres propio estos roles pueden no existir; en ese caso se omiten.
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- Para Storage mantén el bucket `nexo` privado.
--
-- Verificación (las tres consultas deben devolver cero filas; la segunda puede
-- mostrar políticas que hayas creado tú a propósito):
-- SELECT tablename FROM pg_tables WHERE schemaname='public' AND NOT rowsecurity;
-- SELECT tablename, policyname, roles FROM pg_policies WHERE schemaname='public';
-- SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
--   WHERE table_schema='public' AND grantee IN ('anon','authenticated');
