-- On a disposable database with the hosted web migrations applied, run with psql -X -v ON_ERROR_STOP=1.
BEGIN;
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  fn text;
  listed text[];
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.web_record_model_file(text,text,text,text,text,text,bigint,text,integer,timestamptz,text)',
    'public.web_model_files(text,text)'
  ] LOOP
    IF has_function_privilege('anon', fn, 'EXECUTE')
       OR has_function_privilege('authenticated', fn, 'EXECUTE')
       OR NOT has_function_privilege('service_role', fn, 'EXECUTE') THEN
      RAISE EXCEPTION '% must be server-only', fn;
    END IF;
  END LOOP;
  IF has_table_privilege('anon', 'public.model_files', 'SELECT')
     OR has_table_privilege('authenticated', 'public.model_files', 'SELECT')
     OR NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.model_files'::regclass) THEN
    RAISE EXCEPTION 'model_files must be closed to browsers';
  END IF;

  INSERT INTO public.users (id, email, display_name) VALUES
    ('mf-alex', 'alex-mf@example.test', 'Alex'), ('mf-bea', 'bea-mf@example.test', 'Bea');
  INSERT INTO public.models (id, owner_id, name) VALUES
    ('mf-plant', 'mf-alex', 'Plant room'), ('mf-roof', 'mf-alex', 'Roof');

  IF public.web_record_model_file('f-one', 'mf-plant', 'mf-alex', 'printed_set', 'Permit set', 'application/pdf',
       1200, 'aa', NULL, '2026-11-30T10:00:00Z', 'sets/mf-plant/prints/one.pdf') IS DISTINCT FROM 'saved' THEN
    RAISE EXCEPTION 'A first record must be saved';
  END IF;
  IF public.web_record_model_file('f-one', 'mf-plant', 'mf-bea', 'issued_set', 'Changed', 'text/plain',
       1, 'bb', 9, '2026-11-30T12:00:00Z', 'sets/mf-plant/prints/one.pdf') IS DISTINCT FROM 'exists'
     OR public.web_record_model_file('f-other', 'mf-plant', 'mf-bea', 'printed_set', 'Changed', 'application/pdf',
       1, 'bb', NULL, '2026-11-30T12:00:00Z', 'sets/mf-plant/prints/one.pdf') IS DISTINCT FROM 'exists'
     OR (SELECT count(*) FROM public.model_files WHERE model_id = 'mf-plant') <> 1
     OR (SELECT name || '/' || created_by || '/' || size_bytes FROM public.model_files WHERE id = 'f-one')
       IS DISTINCT FROM 'Permit set/mf-alex/1200' THEN
    RAISE EXCEPTION 'Recording the same file or storage key again must change nothing';
  END IF;

  IF public.web_record_model_file('f-lost', 'mf-gone', 'mf-alex', 'printed_set', 'Lost', 'application/pdf',
       1, 'cc', NULL, '2026-11-30T10:00:00Z', 'sets/mf-gone/prints/lost.pdf') IS DISTINCT FROM 'no_model'
     OR EXISTS (SELECT 1 FROM public.model_files WHERE id = 'f-lost') THEN
    RAISE EXCEPTION 'A file of a missing model must not be saved';
  END IF;

  IF public.web_record_model_file('f-two', 'mf-plant', 'mf-nobody', 'issued_set', 'Issue 2', 'application/pdf',
       3400, 'dd', 2, '2026-11-30T11:00:00Z', 'issues/i-2/set.pdf') IS DISTINCT FROM 'saved'
     OR (SELECT created_by FROM public.model_files WHERE id = 'f-two') IS NOT NULL THEN
    RAISE EXCEPTION 'An unknown maker must be saved as no maker';
  END IF;
  IF public.web_record_model_file('f-roof', 'mf-roof', 'mf-bea', 'printed_set', 'Roof set', 'application/pdf',
       500, 'ee', NULL, '2026-11-30T09:00:00Z', 'sets/mf-roof/prints/roof.pdf') IS DISTINCT FROM 'saved' THEN
    RAISE EXCEPTION 'A second model must take its own files';
  END IF;

  SELECT array_agg(f.id || ':' || coalesce(f.created_by_name, '-') || ':' || coalesce(f.revision::text, '-'))
    INTO listed FROM public.web_model_files('mf-plant', NULL) AS f;
  IF listed IS DISTINCT FROM ARRAY['f-two:-:2', 'f-one:Alex:-'] THEN
    RAISE EXCEPTION 'A model lists its own files newest first with each maker''s name, got %', listed;
  END IF;
  IF (SELECT f.model_id || '/' || f.created_by_name || '/' || f.storage_key FROM public.web_model_files(NULL, 'f-roof') AS f)
       IS DISTINCT FROM 'mf-roof/Bea/sets/mf-roof/prints/roof.pdf'
     OR EXISTS (SELECT 1 FROM public.web_model_files('mf-plant', 'f-roof'))
     OR EXISTS (SELECT 1 FROM public.web_model_files(NULL, 'f-lost'))
     OR EXISTS (SELECT 1 FROM public.web_model_files(NULL, NULL)) THEN
    RAISE EXCEPTION 'One file is found by its id, within the model asked for, and nothing is listed without a question';
  END IF;

  DELETE FROM public.users WHERE id = 'mf-bea';
  IF (SELECT count(*) FROM public.web_model_files('mf-roof', NULL) AS f WHERE f.created_by IS NULL AND f.created_by_name IS NULL) <> 1 THEN
    RAISE EXCEPTION 'A file must outlive its maker''s account';
  END IF;

  DELETE FROM public.models WHERE id = 'mf-plant';
  IF EXISTS (SELECT 1 FROM public.model_files WHERE model_id = 'mf-plant')
     OR (SELECT count(*) FROM public.model_files) <> 1 THEN
    RAISE EXCEPTION 'Deleting a model must delete its file rows and no others';
  END IF;
END
$test$;
ROLLBACK;
