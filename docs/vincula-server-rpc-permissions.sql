-- Reviewed legacy maintenance/server RPCs: no interactive clients use these.
-- Preserve server/trigger access while removing direct browser invocation.
BEGIN;
REVOKE EXECUTE ON FUNCTION public._bcast_bump(uuid,text,integer),
 public.recompute_broadcast_counts(uuid), public.merge_duplicate_contacts(),
 public.claim_ai_reply_slot(uuid,integer), public.record_webhook_failure(uuid,integer)
 FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._bcast_bump(uuid,text,integer),
 public.recompute_broadcast_counts(uuid), public.merge_duplicate_contacts(),
 public.claim_ai_reply_slot(uuid,integer), public.record_webhook_failure(uuid,integer)
 TO service_role;
COMMIT;
