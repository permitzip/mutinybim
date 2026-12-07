-- Active browser session tracking (id, label, last_seen_at), full credential
-- revocation on password reset / password change, and guarded identity unlink.

ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS id TEXT,
  ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT 'Browser',
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

UPDATE public.sessions SET id = gen_random_uuid()::text WHERE id IS NULL;
UPDATE public.sessions SET last_seen_at = created_at WHERE last_seen_at IS NULL;

ALTER TABLE public.sessions
  ALTER COLUMN id SET DEFAULT (gen_random_uuid()::text),
  ALTER COLUMN id SET NOT NULL,
  ALTER COLUMN last_seen_at SET DEFAULT now(),
  ALTER COLUMN last_seen_at SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS sessions_id_unique ON public.sessions (id);

-- Atomic password reset redemption: consumes the reset link, saves the new
-- password, clears any remaining reset links, and revokes every browser
-- session, agent key, and outside assistant grant/code/session for the account.
CREATE OR REPLACE FUNCTION public.web_redeem_password_reset(p_token_hash TEXT, p_password_hash TEXT)
RETURNS TEXT
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_user_id TEXT;
BEGIN
  -- A second caller waits on this row's lock, then finds it gone.
  DELETE FROM public.password_resets AS r
  WHERE r.token_hash = p_token_hash AND r.expires_at > now()
  RETURNING r.user_id INTO v_user_id;
  IF v_user_id IS NULL THEN
    RETURN NULL;
  END IF;
  DELETE FROM public.password_resets WHERE user_id = v_user_id;
  UPDATE public.users SET password_hash = p_password_hash WHERE id = v_user_id;
  DELETE FROM public.sessions WHERE user_id = v_user_id;
  DELETE FROM public.agent_keys WHERE user_id = v_user_id;
  DELETE FROM public.assistant_codes WHERE user_id = v_user_id;
  DELETE FROM public.assistant_sessions WHERE user_id = v_user_id;
  DELETE FROM public.assistant_grants WHERE user_id = v_user_id;
  RETURN v_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.web_redeem_password_reset(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_redeem_password_reset(TEXT, TEXT) TO service_role;

-- Atomic credential revocation for password change or recovery: revokes all
-- browser sessions (except an optional current session), all agent keys, and
-- all outside assistant codes/sessions/grants.
CREATE OR REPLACE FUNCTION public.web_revoke_account_credentials(
  p_user_id TEXT,
  p_keep_session_hash TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF p_keep_session_hash IS NULL THEN
    DELETE FROM public.sessions WHERE user_id = p_user_id;
  ELSE
    DELETE FROM public.sessions WHERE user_id = p_user_id AND token_hash <> p_keep_session_hash;
  END IF;
  DELETE FROM public.agent_keys WHERE user_id = p_user_id;
  DELETE FROM public.assistant_codes WHERE user_id = p_user_id;
  DELETE FROM public.assistant_sessions WHERE user_id = p_user_id;
  DELETE FROM public.assistant_grants WHERE user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.web_revoke_account_credentials(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_revoke_account_credentials(TEXT, TEXT) TO service_role;

-- Guarded OAuth identity unlink: refuses to remove the account's last way to sign in.
CREATE OR REPLACE FUNCTION public.web_unlink_identity(p_user_id TEXT, p_provider TEXT)
RETURNS TEXT
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_password_hash TEXT;
  v_has_target BOOLEAN;
  v_other_identities INT;
BEGIN
  SELECT password_hash INTO v_password_hash
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.identities
    WHERE user_id = p_user_id AND provider = p_provider
  ) INTO v_has_target;
  IF NOT v_has_target THEN
    RETURN 'not_found';
  END IF;

  SELECT count(*) INTO v_other_identities
  FROM public.identities
  WHERE user_id = p_user_id AND provider <> p_provider;

  IF v_password_hash IS NULL AND v_other_identities = 0 THEN
    RETURN 'last_auth_method';
  END IF;

  DELETE FROM public.identities
  WHERE user_id = p_user_id AND provider = p_provider;
  RETURN 'deleted';
END;
$$;

REVOKE ALL ON FUNCTION public.web_unlink_identity(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_unlink_identity(TEXT, TEXT) TO service_role;
