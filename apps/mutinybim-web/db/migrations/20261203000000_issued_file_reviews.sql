-- One invitation to one stored, version-pinned PDF. A file review never
-- creates a model share. Only the app's service role may call these routines.
CREATE TABLE public.issued_file_reviews (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES public.model_files(id) ON DELETE CASCADE,
  created_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  recipient_email TEXT NOT NULL,
  recipient_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  revision INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  explanation TEXT NOT NULL CHECK (length(explanation) <= 500),
  state TEXT NOT NULL CHECK (state IN ('draft', 'pending', 'accepted', 'withdrawn')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX issued_file_reviews_file ON public.issued_file_reviews(file_id, created_at DESC);
ALTER TABLE public.issued_file_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.issued_file_reviews FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.issued_file_reviews TO service_role;

CREATE FUNCTION public.web_draft_issued_file_review(
  p_id TEXT, p_file TEXT, p_actor TEXT, p_email TEXT, p_revision INTEGER, p_sha256 TEXT,
  p_explanation TEXT, p_now TIMESTAMPTZ, p_expires_at TIMESTAMPTZ
) RETURNS BOOLEAN LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  WITH locked AS (
    SELECT f.id, f.revision, f.sha256, m.owner_id FROM public.model_files f JOIN public.models m ON m.id = f.model_id
    WHERE f.id = p_file AND m.owner_id = p_actor AND f.kind = 'issued_set' AND f.content_type = 'application/pdf'
      AND f.revision = p_revision AND f.sha256 = p_sha256
      AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = m.owner_id AND u.email_confirmed_at IS NOT NULL)
    FOR SHARE OF m, f
  ), made AS (
    INSERT INTO public.issued_file_reviews
      (id, file_id, created_by, recipient_email, revision, sha256, explanation, state, expires_at, created_at, changed_at)
    SELECT p_id, id, owner_id, p_email, revision, sha256, p_explanation, 'draft', p_expires_at, p_now, p_now
    FROM locked ON CONFLICT DO NOTHING RETURNING id
  )
  SELECT EXISTS (SELECT 1 FROM made)
$$;

CREATE FUNCTION public.web_issued_file_review_change(
  p_action TEXT, p_id TEXT, p_file TEXT, p_actor TEXT, p_now TIMESTAMPTZ, p_expires_at TIMESTAMPTZ
) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_action IN ('publish', 'withdraw') THEN
    -- Lock the parent so an ownership change cannot race a publication.
    PERFORM 1 FROM public.model_files f JOIN public.models m ON m.id = f.model_id
      WHERE f.id = p_file AND m.owner_id = p_actor FOR SHARE OF m, f;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  IF p_action = 'publish' THEN
    UPDATE public.issued_file_reviews AS r SET state = 'pending', changed_at = p_now, expires_at = p_expires_at
      WHERE r.id = p_id AND r.file_id = p_file AND r.created_by = p_actor AND r.state = 'draft' AND r.expires_at > p_now
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_actor AND u.email_confirmed_at IS NOT NULL)
        AND EXISTS (SELECT 1 FROM public.model_files f WHERE f.id = r.file_id AND f.kind = 'issued_set'
          AND f.content_type = 'application/pdf' AND f.revision = r.revision AND f.sha256 = r.sha256);
  ELSIF p_action = 'withdraw' THEN
    UPDATE public.issued_file_reviews AS r SET state = 'withdrawn', changed_at = p_now
      WHERE r.id = p_id AND r.file_id = p_file AND r.state <> 'withdrawn';
  ELSIF p_action = 'accept' THEN
    UPDATE public.issued_file_reviews AS r SET state = 'accepted', changed_at = p_now, recipient_id = p_actor
      WHERE r.id = p_id AND r.state = 'pending' AND r.expires_at > p_now
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_actor
          AND lower(u.email) = r.recipient_email AND u.email_confirmed_at IS NOT NULL)
        AND EXISTS (SELECT 1 FROM public.model_files f WHERE f.id = r.file_id AND f.kind = 'issued_set'
          AND f.content_type = 'application/pdf' AND f.revision = r.revision AND f.sha256 = r.sha256);
  ELSE
    RETURN false;
  END IF;
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.web_issued_file_reviews(p_file TEXT, p_id TEXT, p_actor TEXT, p_now TIMESTAMPTZ)
RETURNS TABLE (id TEXT, file_id TEXT, recipient_email TEXT, revision INTEGER, sha256 TEXT,
  explanation TEXT, state TEXT, expires_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT r.id, r.file_id, r.recipient_email, r.revision, r.sha256, r.explanation, r.state, r.expires_at
  FROM public.issued_file_reviews r JOIN public.model_files f ON f.id = r.file_id
  JOIN public.models m ON m.id = f.model_id
  WHERE (p_id IS NULL AND r.file_id = p_file AND m.owner_id = p_actor)
    OR (p_file IS NULL AND r.id = p_id AND f.kind = 'issued_set' AND f.content_type = 'application/pdf'
      AND f.revision = r.revision AND f.sha256 = r.sha256
      AND ((r.state = 'pending' AND r.expires_at > p_now) OR (r.state = 'accepted' AND r.recipient_id = p_actor))
      AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_actor
        AND lower(u.email) = r.recipient_email AND u.email_confirmed_at IS NOT NULL))
  ORDER BY r.created_at DESC, r.id
$$;

REVOKE ALL ON FUNCTION public.web_draft_issued_file_review(TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.web_issued_file_review_change(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.web_issued_file_reviews(TEXT, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.web_draft_issued_file_review(TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.web_issued_file_review_change(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.web_issued_file_reviews(TEXT, TEXT, TEXT, TIMESTAMPTZ) TO service_role;
