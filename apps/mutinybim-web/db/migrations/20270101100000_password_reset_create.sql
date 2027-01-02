-- Makes a password reset link in one step. Deleting the old link and adding the
-- new one were separate requests, so two at once left two working links, and a
-- failure in between left none. With p_replace false, earlier links stay until
-- the new one's email has been accepted.

-- The order links were made in. created_at can repeat, or go back with the clock.
ALTER TABLE public.password_resets ADD COLUMN IF NOT EXISTS issue_order BIGINT GENERATED ALWAYS AS IDENTITY;

-- A lock orders writers but cannot refresh a repeatable-read snapshot. A
-- replacement missed by DELETE must still conflict. Already delivered legacy
-- links and staged mail do not compete for the one replacement slot.
ALTER TABLE public.password_resets ADD COLUMN IF NOT EXISTS replaces_prior BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS password_resets_one_replacement
  ON public.password_resets (user_id) WHERE replaces_prior;

CREATE OR REPLACE FUNCTION public.web_create_password_reset(
  p_token_hash TEXT,
  p_user_id TEXT,
  p_expires_at TIMESTAMPTZ,
  p_replace BOOLEAN DEFAULT TRUE
)
RETURNS VOID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  -- One account's links are made one at a time, so issue_order is their order.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mutinybim-web:reset:' || p_user_id, 0));
  IF p_replace THEN
    DELETE FROM public.password_resets WHERE user_id = p_user_id;
  END IF;
  -- A row someone else holds is already being removed. Waiting for it could deadlock.
  DELETE FROM public.password_resets WHERE token_hash IN (
    SELECT r.token_hash FROM public.password_resets AS r
    WHERE r.expires_at <= pg_catalog.now() FOR UPDATE SKIP LOCKED
  );
  INSERT INTO public.password_resets (token_hash, user_id, expires_at, replaces_prior)
  VALUES (p_token_hash, p_user_id, p_expires_at, p_replace)
  ON CONFLICT (user_id) WHERE replaces_prior DO NOTHING;
  IF NOT FOUND THEN
    RAISE serialization_failure USING MESSAGE = 'A newer reset link was issued. Retry in a fresh transaction.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.web_create_password_reset(TEXT, TEXT, TIMESTAMPTZ, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_create_password_reset(TEXT, TEXT, TIMESTAMPTZ, BOOLEAN) TO service_role;
