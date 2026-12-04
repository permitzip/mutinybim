-- Run on a disposable database with the hosted migrations applied.
BEGIN;
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  fn text;
  at_time timestamptz := '2026-12-03T10:00:00Z';
  later timestamptz := '2026-12-04T10:00:00Z';
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.web_draft_issued_file_review(text,text,text,text,integer,text,text,timestamptz,timestamptz)',
    'public.web_issued_file_review_change(text,text,text,text,timestamptz,timestamptz)',
    'public.web_issued_file_reviews(text,text,text,timestamptz)'
  ] LOOP
    IF has_function_privilege('anon', fn, 'EXECUTE') OR has_function_privilege('authenticated', fn, 'EXECUTE')
       OR NOT has_function_privilege('service_role', fn, 'EXECUTE') THEN
      RAISE EXCEPTION '% must be server-only', fn;
    END IF;
  END LOOP;
  IF has_table_privilege('anon', 'public.issued_file_reviews', 'SELECT')
     OR has_table_privilege('authenticated', 'public.issued_file_reviews', 'SELECT')
     OR NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.issued_file_reviews'::regclass) THEN
    RAISE EXCEPTION 'Issued reviews must not be visible to browser accounts';
  END IF;

  INSERT INTO public.users (id, email, display_name, email_confirmed_at) VALUES
    ('ir-ow', 'owner@example.test', 'Owner', at_time),
    ('ir-ok', 'reviewer@example.test', 'Reviewer', NULL),
    ('ir-other', 'other@example.test', 'Other', at_time);
  INSERT INTO public.models (id, owner_id, name) VALUES ('ir-plant', 'ir-ow', 'Plant room');
  INSERT INTO public.model_files (id, model_id, kind, name, content_type, size_bytes, sha256, revision, storage_key) VALUES
    ('ir-file', 'ir-plant', 'issued_set', 'Issued PDF', 'application/pdf', 123, 'sha12', 12, 'ir/sets/issued.pdf'),
    ('ir-print', 'ir-plant', 'printed_set', 'Print', 'application/pdf', 12, 'sha13', 13, 'ir/sets/print.pdf');

  IF public.web_draft_issued_file_review('not-issue', 'ir-print', 'ir-ow', 'reviewer@example.test', 13, 'sha13', '', at_time, later)
     OR public.web_draft_issued_file_review('not-owned', 'ir-file', 'ir-other', 'reviewer@example.test', 12, 'sha12', '', at_time, later)
     OR NOT public.web_draft_issued_file_review('ir-share', 'ir-file', 'ir-ow', 'reviewer@example.test', 12, 'sha12', 'Shared note', at_time, later) THEN
    RAISE EXCEPTION 'Only the owner can preview an invitation on a pinned issued set';
  END IF;
  IF EXISTS (SELECT 1 FROM public.web_issued_file_reviews(NULL, 'ir-share', 'ir-ok', at_time))
     OR public.web_issued_file_review_change('publish', 'ir-share', 'ir-file', 'ir-other', at_time, later) THEN
    RAISE EXCEPTION 'Preview cannot be used as approval';
  END IF;
  UPDATE public.model_files SET sha256 = 'different' WHERE id = 'ir-file';
  IF public.web_issued_file_review_change('publish', 'ir-share', 'ir-file', 'ir-ow', at_time, later) THEN
    RAISE EXCEPTION 'A changed fingerprint invalidates approval';
  END IF;
  UPDATE public.model_files SET sha256 = 'sha12' WHERE id = 'ir-file';
  IF NOT public.web_issued_file_review_change('publish', 'ir-share', 'ir-file', 'ir-ow', at_time, later)
     OR public.web_issued_file_review_change('accept', 'ir-share', NULL, 'ir-ok', at_time, NULL)
     OR public.web_issued_file_review_change('accept', 'ir-share', NULL, 'ir-other', at_time, NULL) THEN
    RAISE EXCEPTION 'A published invitation still needs its named and confirmed recipient';
  END IF;
  UPDATE public.users SET email_confirmed_at = at_time WHERE id = 'ir-ok';
  IF NOT public.web_issued_file_review_change('accept', 'ir-share', NULL, 'ir-ok', at_time, NULL)
     OR public.web_issued_file_review_change('accept', 'ir-share', NULL, 'ir-ok', at_time, NULL) THEN
    RAISE EXCEPTION 'Exactly one acceptance binds the verified account';
  END IF;
  IF (SELECT sha256 || ':' || revision::text || ':' || explanation FROM public.web_issued_file_reviews(NULL, 'ir-share', 'ir-ok', later))
       IS DISTINCT FROM 'sha12:12:Shared note'
     OR EXISTS (SELECT 1 FROM public.web_issued_file_reviews(NULL, 'ir-share', 'ir-other', later))
     OR EXISTS (SELECT 1 FROM public.model_shares WHERE model_id = 'ir-plant') THEN
    RAISE EXCEPTION 'Accepted access is to the pinned file and note, never the model';
  END IF;
  IF NOT public.web_issued_file_review_change('withdraw', 'ir-share', 'ir-file', 'ir-ow', later, NULL) THEN
    RAISE EXCEPTION 'The owner must be able to withdraw an issued review';
  END IF;
  IF EXISTS (SELECT 1 FROM public.web_issued_file_reviews(NULL, 'ir-share', 'ir-ok', later))
     OR NOT EXISTS (SELECT 1 FROM public.model_files WHERE id = 'ir-file') THEN
    RAISE EXCEPTION 'Withdrawal must deny access without deleting the issued file';
  END IF;
END
$test$;
ROLLBACK;
