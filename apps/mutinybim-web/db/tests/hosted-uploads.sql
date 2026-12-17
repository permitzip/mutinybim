-- Disposable database, all web migrations applied. Run with psql -X -v ON_ERROR_STOP=1.
BEGIN;
SET LOCAL ROLE service_role;
DO $test$
DECLARE
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  u text := 'upload-user';
  m text := 'upload-model';
BEGIN
  IF has_table_privilege('authenticated','public.storage_uploads','SELECT')
    OR has_function_privilege('anon','public.web_upload_usage(text)','EXECUTE') THEN
    RAISE EXCEPTION 'private storage exposed';
  END IF;
  INSERT INTO public.users(id,email,display_name) VALUES (u,'storage@example.test','Sample'),('guest','guest@example.test','Guest');
  INSERT INTO public.models(id,owner_id,name) VALUES (m,u,'Sample');
  IF public.web_upload_usage(u)->>'quota' <> '10737418240' OR EXISTS (SELECT FROM public.storage_accounts WHERE user_id=u) THEN
    RAISE EXCEPTION 'usage should be lazy';
  END IF;
  IF public.web_reserve_upload(a,'guest',m,'included','a.pdf','drawing',7,NULL) <> 'denied' THEN RAISE EXCEPTION 'unrelated grant'; END IF;
  IF public.web_reserve_upload(a,u,m,'included','a.pdf','drawing',7,NULL) <> 'reserved' THEN RAISE EXCEPTION 'reserve'; END IF;
  UPDATE public.storage_accounts SET quota_bytes=10 WHERE user_id=u;
  IF public.web_reserve_upload(b,u,m,'included','b.pdf','drawing',4,NULL) <> 'full' THEN RAISE EXCEPTION 'overspent'; END IF;
  IF public.web_commit_upload(a,u,'included',6,NULL) OR public.web_commit_upload(a,u,'other',7,NULL)
     OR public.web_commit_upload(a,'guest','included',7,NULL) THEN RAISE EXCEPTION 'mismatch accepted'; END IF;
  IF NOT public.web_commit_upload(a,u,'included',7,NULL) THEN RAISE EXCEPTION 'commit'; END IF;
  IF NOT public.web_commit_upload(a,u,'included',7,NULL) OR public.web_upload_usage(u)->>'used' <> '7' THEN RAISE EXCEPTION 'retry'; END IF;
  PERFORM public.web_reserve_upload(b,u,m,'included','b.pdf','drawing',3,NULL);
  UPDATE public.storage_uploads SET cancelled=true WHERE id=b;
  IF public.web_commit_upload(b,u,'included',3,NULL) OR public.web_upload_usage(u)->>'reserved' <> '3' THEN
    RAISE EXCEPTION 'cancelled PUT must remain charged until expiry and cannot publish';
  END IF;
  UPDATE public.storage_uploads SET cancelled=false, expires_at=now()-interval '2 hours' WHERE id=b;
  IF public.web_commit_upload(b,u,'included',3,NULL) THEN RAISE EXCEPTION 'expired'; END IF;
  IF NOT EXISTS (SELECT FROM public.web_reap_uploads('included') x WHERE x=b) THEN RAISE EXCEPTION 'cleanup'; END IF;
  IF public.web_reserve_upload(c,u,NULL,'included','a.png','asset',3,repeat('a',64)) <> 'reserved' THEN RAISE EXCEPTION 'shared quota'; END IF;
  IF NOT public.web_commit_upload(c,u,'included',3,jsonb_build_object('sha256',repeat('a',64),'storageKey','sample','contentType','image/png')) THEN RAISE EXCEPTION 'library'; END IF;
  IF public.web_reserve_upload(b,u,NULL,'included','a.png','asset',3,repeat('a',64)) <> 'owned' THEN RAISE EXCEPTION 'dedup'; END IF;
  DELETE FROM public.models WHERE id=m;
  IF public.web_upload_usage(u)->>'used' <> '3' OR public.web_upload_usage(u)->>'reserved' <> '0' THEN RAISE EXCEPTION 'release'; END IF;
END $test$;
ROLLBACK;
