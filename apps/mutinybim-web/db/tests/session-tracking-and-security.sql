-- On a disposable database with the hosted web migrations applied, run with psql -X -v ON_ERROR_STOP=1.
BEGIN;
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  rpc_revoke text := 'public.web_revoke_account_credentials(text,text)';
  rpc_unlink text := 'public.web_unlink_identity(text,text)';
  rpc_reset text := 'public.web_redeem_password_reset(text,text)';
  res text;
BEGIN
  -- All three security RPCs must be server-only.
  IF has_function_privilege('anon', rpc_revoke, 'EXECUTE') OR has_function_privilege('authenticated', rpc_revoke, 'EXECUTE')
     OR has_function_privilege('anon', rpc_unlink, 'EXECUTE') OR has_function_privilege('authenticated', rpc_unlink, 'EXECUTE')
     OR has_function_privilege('anon', rpc_reset, 'EXECUTE') OR has_function_privilege('authenticated', rpc_reset, 'EXECUTE') THEN
    RAISE EXCEPTION 'Security RPCs must be restricted to service_role';
  END IF;

  -- Seed two users: Sam (password + two identities) and Dana (OIDC-only, one identity).
  INSERT INTO public.users (id, email, display_name, password_hash) VALUES
    ('sec-sam', 'sam-sec@example.test', 'Sam', 'old-pw'),
    ('sec-dana', 'dana-sec@example.test', 'Dana', NULL);
  INSERT INTO public.identities (provider, subject, user_id, email) VALUES
    ('google', 'sub-sam-g', 'sec-sam', 'sam-sec@example.test'),
    ('github', 'sub-sam-gh', 'sec-sam', 'sam-sec@example.test'),
    ('google', 'sub-dana-g', 'sec-dana', 'dana-sec@example.test');

  -- Active session tracking columns default cleanly.
  INSERT INTO public.sessions (token_hash, user_id, expires_at, label) VALUES
    ('sam-sess-keep', 'sec-sam', now() + interval '1 day', 'Chrome on macOS'),
    ('sam-sess-other', 'sec-sam', now() + interval '1 day', 'Firefox on Windows'),
    ('dana-sess-1', 'sec-dana', now() + interval '1 day', 'Safari on macOS');
  IF EXISTS (SELECT 1 FROM public.sessions WHERE user_id IN ('sec-sam', 'sec-dana') AND (id IS NULL OR last_seen_at IS NULL)) THEN
    RAISE EXCEPTION 'Session id and last_seen_at defaults were not populated';
  END IF;

  -- Seed agent keys and outside assistant credentials for both users.
  INSERT INTO public.agent_keys (id, user_id, name, token_hash) VALUES
    ('ak-sam', 'sec-sam', 'Sam CLI', 'ak-sam-hash'),
    ('ak-dana', 'sec-dana', 'Dana CLI', 'ak-dana-hash');
  INSERT INTO public.assistant_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, resource, scope, expires_at) VALUES
    ('ac-sam', 'c1', 'sec-sam', 'https://client.example/cb', 'chal', 'https://app.example/mcp', 'bim', now() + interval '5 minutes'),
    ('ac-dana', 'c1', 'sec-dana', 'https://client.example/cb', 'chal', 'https://app.example/mcp', 'bim', now() + interval '5 minutes');
  INSERT INTO public.assistant_grants (id, user_id, client_id, client_name, resource, scope, access_hash, access_expires_at, refresh_hash, refresh_expires_at) VALUES
    ('ag-sam', 'sec-sam', 'c1', 'Client', 'https://app.example/mcp', 'bim', 'ah-sam', now() + interval '1 hour', 'rh-sam', now() + interval '7 days'),
    ('ag-dana', 'sec-dana', 'c1', 'Client', 'https://app.example/mcp', 'bim', 'ah-dana', now() + interval '1 hour', 'rh-dana', now() + interval '7 days');
  INSERT INTO public.assistant_sessions (id, user_id, grant_id, family, families, run_id, init, created_at, last_seen_at) VALUES
    ('as-sam', 'sec-sam', 'ag-sam', 'core', '["core"]'::jsonb, 'run-1', '{}'::jsonb, 1000, 1000),
    ('as-dana', 'sec-dana', 'ag-dana', 'core', '["core"]'::jsonb, 'run-2', '{}'::jsonb, 1000, 1000);

  -- Password-change revocation keeps only the current session and revokes all other credentials for Sam only.
  PERFORM public.web_revoke_account_credentials('sec-sam', 'sam-sess-keep');
  IF (SELECT count(*) FROM public.sessions WHERE user_id = 'sec-sam') <> 1
     OR NOT EXISTS (SELECT 1 FROM public.sessions WHERE token_hash = 'sam-sess-keep') THEN
    RAISE EXCEPTION 'web_revoke_account_credentials did not keep exactly the current session';
  END IF;
  IF EXISTS (SELECT 1 FROM public.agent_keys WHERE user_id = 'sec-sam')
     OR EXISTS (SELECT 1 FROM public.assistant_codes WHERE user_id = 'sec-sam')
     OR EXISTS (SELECT 1 FROM public.assistant_sessions WHERE user_id = 'sec-sam')
     OR EXISTS (SELECT 1 FROM public.assistant_grants WHERE user_id = 'sec-sam') THEN
    RAISE EXCEPTION 'web_revoke_account_credentials left Sam credentials behind';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sessions WHERE user_id = 'sec-dana')
     OR NOT EXISTS (SELECT 1 FROM public.agent_keys WHERE user_id = 'sec-dana')
     OR NOT EXISTS (SELECT 1 FROM public.assistant_grants WHERE user_id = 'sec-dana') THEN
    RAISE EXCEPTION 'web_revoke_account_credentials affected another user';
  END IF;

  -- Password reset revocation ends everything for Dana (sessions, agent keys, assistant credentials).
  INSERT INTO public.password_resets (token_hash, user_id, expires_at) VALUES
    ('dana-reset', 'sec-dana', now() + interval '1 hour');
  res := public.web_redeem_password_reset('dana-reset', 'dana-new-pw');
  IF res IS DISTINCT FROM 'sec-dana' THEN
    RAISE EXCEPTION 'web_redeem_password_reset failed for Dana';
  END IF;
  IF EXISTS (SELECT 1 FROM public.sessions WHERE user_id = 'sec-dana')
     OR EXISTS (SELECT 1 FROM public.agent_keys WHERE user_id = 'sec-dana')
     OR EXISTS (SELECT 1 FROM public.assistant_codes WHERE user_id = 'sec-dana')
     OR EXISTS (SELECT 1 FROM public.assistant_sessions WHERE user_id = 'sec-dana')
     OR EXISTS (SELECT 1 FROM public.assistant_grants WHERE user_id = 'sec-dana') THEN
    RAISE EXCEPTION 'web_redeem_password_reset left Dana credentials behind';
  END IF;

  -- Guarded identity unlink: Dana now has a password so unlinking Google succeeds;
  -- removing password while having only one identity refuses unlink.
  UPDATE public.users SET password_hash = NULL WHERE id = 'sec-dana';
  IF public.web_unlink_identity('sec-dana', 'google') IS DISTINCT FROM 'last_auth_method' THEN
    RAISE EXCEPTION 'Expected last_auth_method when removing the sole identity without password';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.identities WHERE user_id = 'sec-dana' AND provider = 'google') THEN
    RAISE EXCEPTION 'Refused unlink deleted the identity';
  END IF;

  UPDATE public.users SET password_hash = 'dana-new-pw' WHERE id = 'sec-dana';
  IF public.web_unlink_identity('sec-dana', 'google') IS DISTINCT FROM 'deleted' THEN
    RAISE EXCEPTION 'Expected deleted once Dana has a password';
  END IF;
  IF public.web_unlink_identity('sec-dana', 'google') IS DISTINCT FROM 'not_found' THEN
    RAISE EXCEPTION 'Expected not_found on second unlink';
  END IF;
END;
$test$;
ROLLBACK;
