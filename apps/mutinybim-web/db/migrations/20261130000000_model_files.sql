-- The files a model has stored (#30): one row per printed or issued set, so
-- the model's Files page can list them for everyone the model is shared with,
-- whoever's assistant made them. The bytes stay in the app's data folder;
-- storage_key says where. kind is an open string so later kinds (single
-- printed sheets and views) need no schema change.
CREATE TABLE IF NOT EXISTS public.model_files (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL REFERENCES public.models(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (length(kind) > 0),
  name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  sha256 TEXT NOT NULL,
  revision INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  storage_key TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS model_files_model ON public.model_files (model_id, created_at DESC);
CREATE INDEX IF NOT EXISTS model_files_created_by ON public.model_files (created_by) WHERE created_by IS NOT NULL;
ALTER TABLE public.model_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.model_files FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.model_files TO service_role;

-- Saves a file's row once. 'exists' when it was recorded before (a retried
-- tool call, or a second backfill); 'no_model' when its model is gone. An
-- account that no longer exists leaves the file without a maker.
CREATE OR REPLACE FUNCTION public.web_record_model_file(
  p_id TEXT, p_model TEXT, p_created_by TEXT, p_kind TEXT, p_name TEXT, p_content_type TEXT,
  p_size_bytes BIGINT, p_sha256 TEXT, p_revision INTEGER, p_created_at TIMESTAMPTZ, p_storage_key TEXT
) RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  saved INTEGER;
BEGIN
  -- The lock the foreign key takes anyway, held from here so a delete of the model waits for this row.
  PERFORM 1 FROM public.models WHERE id = p_model FOR KEY SHARE;
  IF NOT FOUND THEN RETURN 'no_model'; END IF;
  INSERT INTO public.model_files (id, model_id, created_by, kind, name, content_type, size_bytes, sha256, revision, created_at, storage_key)
    VALUES (p_id, p_model, (SELECT u.id FROM public.users AS u WHERE u.id = p_created_by), p_kind, p_name, p_content_type,
      p_size_bytes, p_sha256, p_revision, p_created_at, p_storage_key)
    ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS saved = ROW_COUNT;
  RETURN CASE WHEN saved = 1 THEN 'saved' ELSE 'exists' END;
END;
$$;

-- A model's files, newest first, or one file by id, each with its maker's
-- name. One of the two arguments is given.
CREATE OR REPLACE FUNCTION public.web_model_files(p_model TEXT, p_id TEXT)
RETURNS TABLE (
  id TEXT, model_id TEXT, created_by TEXT, created_by_name TEXT, kind TEXT, name TEXT, content_type TEXT,
  size_bytes BIGINT, sha256 TEXT, revision INTEGER, created_at TIMESTAMPTZ, storage_key TEXT
) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT f.id, f.model_id, f.created_by, u.display_name, f.kind, f.name, f.content_type,
    f.size_bytes, f.sha256, f.revision, f.created_at, f.storage_key
  FROM public.model_files AS f
  LEFT JOIN public.users AS u ON u.id = f.created_by
  WHERE (p_model IS NULL OR f.model_id = p_model)
    AND (p_id IS NULL OR f.id = p_id)
    AND (p_model IS NOT NULL OR p_id IS NOT NULL)
  ORDER BY f.created_at DESC, f.id
$$;

REVOKE ALL ON FUNCTION public.web_record_model_file(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, TEXT, INTEGER, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.web_model_files(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_record_model_file(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BIGINT, TEXT, INTEGER, TIMESTAMPTZ, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.web_model_files(TEXT, TEXT) TO service_role;
