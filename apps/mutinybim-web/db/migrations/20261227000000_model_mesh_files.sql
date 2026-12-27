-- Mesh files a hosted model names (an imported object's exact shape), kept as
-- uploads: the same buckets, account limit and cleanup. They differ in two ways.
-- They are named by their content, once per model, and they belong to whoever
-- owns the model, not to whoever brought them. So they go in the owner's own
-- bucket when there is one, where they count against no limit, and they go
-- with the model on a handover.
ALTER TABLE public.storage_uploads ADD COLUMN content_digest text
  CHECK (content_digest ~ '^sha384:[a-f0-9]{96}$');
ALTER TABLE public.storage_uploads ADD CONSTRAINT storage_content_belongs_to_model
  CHECK (content_digest IS NULL OR (model_id IS NOT NULL AND category = 'asset'
    AND counts_toward_quota = (storage_backend_id NOT LIKE 'personal-%')));
-- How the app tells them from uploads, whose names have a dot. It works before this migration too.
ALTER TABLE public.storage_uploads ADD CONSTRAINT storage_content_has_no_name
  CHECK ((content_digest IS NOT NULL) = (name = 'model-content'));
CREATE UNIQUE INDEX storage_model_content ON public.storage_uploads(model_id, content_digest) WHERE content_digest IS NOT NULL;

-- A handover always goes through. If the files that come with a model don't fit
-- the new owner's limit, the account is over it, and every reservation is
-- refused ('full') until there is room: both reserve functions test that themselves.
DO $drop$
DECLARE limit_check text;
BEGIN
  SELECT conname INTO STRICT limit_check FROM pg_constraint
    WHERE conrelid = 'public.storage_accounts'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%quota_bytes%';
  EXECUTE format('ALTER TABLE public.storage_accounts DROP CONSTRAINT %I', limit_check);
END $drop$;

-- 'reserved', 'owned' (this model has it), 'busy' (being stored now), 'full', 'denied',
-- or 'moved' (that bucket isn't the owner's current one: look again).
CREATE FUNCTION public.web_reserve_model_content(p_id uuid, p_actor text, p_model text, p_backend text, p_digest text, p_size bigint)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  previous public.storage_uploads;
  access jsonb;
  owner text;
  included boolean := p_backend NOT LIKE 'personal-%';
BEGIN
  -- Held until this ends, so the model can't be handed over in between. A handover takes the model first too.
  SELECT owner_id INTO owner FROM public.models WHERE id = p_model FOR KEY SHARE;
  IF NOT FOUND THEN RETURN 'denied'; END IF;
  access := public.web_access_to(p_actor, p_model);
  IF access IS NULL OR (access->>'owner_id' IS DISTINCT FROM p_actor AND access->>'role' IS DISTINCT FROM 'edit') THEN RETURN 'denied'; END IF;
  INSERT INTO public.storage_accounts(user_id) VALUES (owner) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM public.storage_accounts WHERE user_id = owner FOR UPDATE;
  DELETE FROM public.storage_uploads WHERE model_id = p_model AND content_digest = p_digest AND NOT committed AND expires_at <= clock_timestamp();
  SELECT * INTO previous FROM public.storage_uploads WHERE model_id = p_model AND content_digest = p_digest;
  IF FOUND THEN RETURN CASE WHEN previous.committed THEN 'owned' ELSE 'busy' END; END IF;
  IF included THEN
    UPDATE public.storage_accounts SET reserved_bytes = reserved_bytes + p_size
      WHERE user_id = owner AND quota_bytes - used_bytes - reserved_bytes >= p_size;
    IF NOT FOUND THEN RETURN 'full'; END IF;
  ELSE
    PERFORM 1 FROM public.user_storage_buckets WHERE user_id = owner AND active AND 'personal-' || id::text = p_backend FOR SHARE;
    IF NOT FOUND THEN RETURN 'moved'; END IF;
  END IF;
  INSERT INTO public.storage_uploads(id, user_id, model_id, storage_backend_id, name, category, size_bytes, content_digest, counts_toward_quota)
    VALUES (p_id, owner, p_model, p_backend, 'model-content', 'asset', p_size, p_digest, included);
  RETURN 'reserved';
END $$;

-- Only the server calls this, after it has read the stored bytes back and they match the digest.
-- Publish a whole edit at once. The only accepted retry is for the same model and digest.
CREATE FUNCTION public.web_commit_model_content(p_actor text, p_model text, p_files jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  access jsonb;
  owner text;
  matched bigint;
  pending uuid[];
  charge bigint;
BEGIN
  IF jsonb_typeof(p_files) IS DISTINCT FROM 'array' OR p_files = '[]'::jsonb THEN RETURN false; END IF;
  SELECT owner_id INTO owner FROM public.models WHERE id = p_model FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM public.storage_accounts WHERE user_id = owner FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Lock every matching row before publishing any of them. IN counts a repeated
  -- reservation only once, so duplicate ids cannot mask a missing or mismatched file.
  WITH locked AS (
    SELECT id, size_bytes, counts_toward_quota, committed, expires_at
      FROM public.storage_uploads
      WHERE model_id = p_model AND user_id = owner AND NOT cancelled
        AND (id, content_digest) IN (SELECT id, digest FROM jsonb_to_recordset(p_files) AS f(id uuid, digest text))
      ORDER BY id FOR UPDATE
  )
  SELECT count(*), array_agg(id) FILTER (WHERE NOT committed),
         coalesce(sum(size_bytes) FILTER (WHERE NOT committed AND counts_toward_quota), 0)
    INTO matched, pending, charge FROM locked WHERE committed OR expires_at > clock_timestamp();
  IF matched <> jsonb_array_length(p_files) THEN RETURN false; END IF;
  access := public.web_access_to(p_actor, p_model);
  IF access IS NULL OR (access->>'owner_id' IS DISTINCT FROM p_actor AND access->>'role' IS DISTINCT FROM 'edit') THEN RETURN false; END IF;
  UPDATE public.storage_uploads SET committed = true WHERE id = ANY(pending);
  UPDATE public.storage_accounts SET reserved_bytes = reserved_bytes - charge, used_bytes = used_bytes + charge
    WHERE user_id = owner AND charge > 0;
  RETURN true;
END $$;

-- Only files that count move from one account's total to the other's. Those in the old owner's
-- bucket stay there, like uploads: readable while that person's credentials work.
CREATE FUNCTION public.web_model_content_follows_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  kept bigint;
  pending bigint;
BEGIN
  IF NOT EXISTS (SELECT FROM public.storage_uploads WHERE model_id = NEW.id AND content_digest IS NOT NULL) THEN RETURN NEW; END IF;
  INSERT INTO public.storage_accounts(user_id) VALUES (NEW.owner_id) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM public.storage_accounts WHERE user_id IN (OLD.owner_id, NEW.owner_id) ORDER BY user_id FOR UPDATE;
  SELECT coalesce(sum(size_bytes) FILTER (WHERE committed), 0), coalesce(sum(size_bytes) FILTER (WHERE NOT committed), 0)
    INTO kept, pending FROM public.storage_uploads
    WHERE model_id = NEW.id AND content_digest IS NOT NULL AND user_id = OLD.owner_id AND counts_toward_quota;
  UPDATE public.storage_uploads SET user_id = NEW.owner_id WHERE model_id = NEW.id AND content_digest IS NOT NULL AND user_id = OLD.owner_id;
  UPDATE public.storage_accounts SET used_bytes = used_bytes - kept, reserved_bytes = reserved_bytes - pending WHERE user_id = OLD.owner_id;
  UPDATE public.storage_accounts SET used_bytes = used_bytes + kept, reserved_bytes = reserved_bytes + pending WHERE user_id = NEW.owner_id;
  RETURN NEW;
END $$;
CREATE TRIGGER model_content_follows_owner AFTER UPDATE OF owner_id ON public.models
FOR EACH ROW WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id) EXECUTE FUNCTION public.web_model_content_follows_owner();

REVOKE ALL ON FUNCTION public.web_reserve_model_content(uuid,text,text,text,text,bigint),
  public.web_commit_model_content(text,text,jsonb), public.web_model_content_follows_owner() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_reserve_model_content(uuid,text,text,text,text,bigint),
  public.web_commit_model_content(text,text,jsonb), public.web_model_content_follows_owner() TO service_role;
