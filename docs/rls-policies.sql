-- ---------------------------------------------------------------------------
-- Nexo CRM · docs/rls-policies.sql
-- Row Level Security como DEFENSA EN PROFUNDIDAD, no como autorización principal.
--
-- La app NO usa Supabase Auth en el navegador: se conecta a PostgreSQL con
-- DATABASE_URL (rol propietario / service-role, que bypasa RLS) y el login es
-- propio (tabla `agent` + JWT HS256 en la cookie nexo_token o en Bearer).
-- La autorización real está en la API (src/lib/auth.ts y src/app/api/_lib/http.ts).
--
-- Estas políticas dan SOLO LECTURA a los roles anon/authenticated de Supabase:
-- nadie que use PostgREST con la llave pública puede escribir en el CRM.
-- Ojo: la llave anon/publishable es pública por diseño; con USING (true) cualquier
-- persona que la tenga podría LEER filas. Si no vas a usar la API REST de
-- Supabase, la opción más segura es no crear estas políticas y revocar todos los
-- privilegios (ver el final del archivo). Aquí se incluyen porque el criterio
-- pedido es "solo lectura", no "sin acceso".
--
-- Idempotente: se puede ejecutar varias veces. NO usa FORCE ROW LEVEL SECURITY,
-- porque eso sí afectaría al rol con el que Nexo escribe (DATABASE_URL).
-- ---------------------------------------------------------------------------

-- 1) RLS activo en TODAS las tablas del esquema public.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- 2) En Supabase los roles ya existen. En un Postgres propio pueden no existir;
--    en ese caso saltamos las políticas (no hacemos CREATE ROLE sin permisos).
DO $$
DECLARE
  t record;
  roles_ok boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
    INTO roles_ok;

  IF NOT roles_ok THEN
    RAISE NOTICE 'Roles anon/authenticated ausentes: RLS queda activo pero sin políticas.';
    RETURN;
  END IF;

  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = t.tablename
        AND policyname = 'nexo_read_only'
    ) THEN
      EXECUTE format(
        'CREATE POLICY nexo_read_only ON public.%I FOR SELECT TO anon, authenticated USING (true)',
        t.tablename
      );
    END IF;
  END LOOP;
END $$;

-- 3) Los roles públicos nunca escriben: solo el servidor (DATABASE_URL / service_role).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated';
    EXECUTE 'GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon, authenticated';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Alternativa más estricta (una sola cuenta, API REST de Supabase sin uso):
-- sustituye el bloque 2 y 3 por estas dos líneas. Con RLS activo y SIN
-- políticas, anon/authenticated no ven ninguna fila:
--
--   REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
--   REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
--
-- Las escrituras siguen pasando por el servidor, que no está sujeto a RLS.
-- Para Storage mantén el bucket `nexo` privado; las operaciones de servidor
-- usan las S3 access keys y no llaves anon en el navegador.
-- ---------------------------------------------------------------------------

-- Verificación:
-- SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname='public';
-- SELECT schemaname, tablename, policyname, cmd, roles FROM pg_policies WHERE schemaname='public';
