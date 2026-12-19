-- Lock the database to the server. Run AFTER the deploy that moves every page
-- onto the API routes (commit "Move browser database calls behind the API").
-- Run once in the Supabase SQL editor. Safe to run again.
--
-- The app now reads and writes only through its own API routes, which use
-- the service role key (it bypasses row-level security). The public anon key
-- is in the browser bundle, so with RLS off anyone could use it to read
-- password hashes or change roles. After this, the anon and authenticated
-- roles can't read or write any table in the public schema.
--
-- 0. Before: see where things stand.
--      select c.relname as table, c.relrowsecurity as rls,
--        (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
--        has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
--        has_table_privilege('anon', c.oid, 'UPDATE') as anon_update
--      from pg_class c join pg_namespace n on n.oid = c.relnamespace
--      where n.nspname = 'public' and c.relkind = 'r'
--      order by rls, c.relname;

-- 1. Drop every policy on public tables. Nothing in the app relies on them
--    any more, and a permissive one would undo step 2. Each is listed in the
--    Messages tab as it goes.
DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' LOOP
    RAISE NOTICE 'Dropping policy % on public."%"', p.policyname, p.tablename;
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
END $$;

-- 2. Row-level security on for every table, with no policies: the anon and
--    authenticated roles see nothing. The service role is unaffected.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
  END LOOP;
END $$;

-- 3. Belt and braces: take away direct table rights from the browser roles,
--    and from tables created later too.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

-- 4. Functions. A SECURITY DEFINER function runs with its owner's rights,
--    so RLS doesn't stop it: take those away from the browser roles (the
--    service role keeps them). Ordinary functions run with the caller's
--    rights and so already can't reach the locked tables. Trigger functions
--    are left alone. Each change is listed in the Messages tab.
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig
             FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.prosecdef AND p.prorettype <> 'trigger'::regtype LOOP
    RAISE NOTICE 'Limiting % to the service role', f.sig;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
  END LOOP;
END $$;

-- 5. After: every row should say rls = true, policies = 0, and false twice.
--    (Re-run the query from step 0.)
