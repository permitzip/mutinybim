-- After the hosted migrations, on a disposable database only. Use psql -X -v ON_ERROR_STOP=1.
BEGIN ISOLATION LEVEL REPEATABLE READ;
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  rpc text := 'public.web_create_password_reset(text,text,timestamptz,boolean)';
  expiry timestamptz := now() + interval '1 hour';
BEGIN
  IF has_function_privilege('anon', rpc, 'EXECUTE') OR has_function_privilege('authenticated', rpc, 'EXECUTE') THEN
    RAISE EXCEPTION 'Creating reset links must be server-only';
  END IF;
  INSERT INTO public.users (id, email, display_name) VALUES
    ('reset-ada', 'ada-reset@example.test', 'Ada'), ('reset-bea', 'bea-reset@example.test', 'Bea');
  PERFORM public.web_create_password_reset('other', 'reset-bea', expiry);
  PERFORM public.web_create_password_reset('first', 'reset-ada', expiry);
  -- Simulate a writer whose snapshot missed the replacement during DELETE.
  BEGIN
    INSERT INTO public.password_resets (token_hash, user_id, expires_at, replaces_prior)
      VALUES ('missed', 'reset-ada', expiry, true);
    RAISE EXCEPTION 'Two replacement links survived';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  PERFORM public.web_create_password_reset('pending', 'reset-ada', expiry, false);
  PERFORM public.web_create_password_reset('later', 'reset-ada', expiry, false);
  IF (SELECT count(*) FROM public.password_resets WHERE user_id = 'reset-ada') <> 3 THEN
    RAISE EXCEPTION 'Staging replaced a working link';
  END IF;
  BEGIN
    PERFORM public.web_create_password_reset('other', 'reset-ada', expiry);
    RAISE EXCEPTION 'A token collision was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF (SELECT count(*) FROM public.password_resets WHERE user_id = 'reset-ada') <> 3 THEN
    RAISE EXCEPTION 'Failed replacement lost the previous links';
  END IF;
  PERFORM public.web_create_password_reset('next', 'reset-ada', expiry);
  IF (SELECT array_agg(token_hash) FROM public.password_resets WHERE user_id = 'reset-ada') IS DISTINCT FROM ARRAY['next']
    OR NOT EXISTS (SELECT FROM public.password_resets WHERE user_id = 'reset-bea' AND token_hash = 'other') THEN
    RAISE EXCEPTION 'Replacement must leave one new link and preserve the other account';
  END IF;
END;
$test$;
ROLLBACK;
