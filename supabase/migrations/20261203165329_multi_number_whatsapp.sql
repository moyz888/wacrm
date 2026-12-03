-- Multiple WhatsApp lines in one account. Preserve every existing conversation.
-- Apply before the application release; add the second config only AFTER deploy.
ALTER TABLE public.whatsapp_config ADD COLUMN display_phone_number text;
ALTER TABLE public.conversations ADD COLUMN whatsapp_config_id uuid;

UPDATE public.conversations c
SET whatsapp_config_id = (
  SELECT w.id FROM public.whatsapp_config w
  WHERE w.account_id = c.account_id ORDER BY w.created_at, w.id LIMIT 1
);

ALTER TABLE public.conversations ADD CONSTRAINT conversations_whatsapp_line_fkey
  FOREIGN KEY (whatsapp_config_id) REFERENCES public.whatsapp_config(id) ON DELETE RESTRICT;
-- The composite FK also blocks moving a configured line to another tenant.
ALTER TABLE public.whatsapp_config ADD CONSTRAINT whatsapp_config_account_line_key UNIQUE (account_id, id);
ALTER TABLE public.conversations ADD CONSTRAINT conversations_whatsapp_line_account_fkey
  FOREIGN KEY (account_id, whatsapp_config_id) REFERENCES public.whatsapp_config(account_id, id) ON DELETE RESTRICT;
CREATE INDEX idx_conversations_whatsapp_line ON public.conversations(whatsapp_config_id);

-- Keep legacy callers working and prevent cross-account or accidental line changes.
CREATE FUNCTION public.set_conversation_whatsapp_line() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE line_account uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.whatsapp_config_id IS NOT NULL
     AND NEW.whatsapp_config_id IS DISTINCT FROM OLD.whatsapp_config_id THEN
    RAISE EXCEPTION 'A conversation must keep its original WhatsApp line' USING ERRCODE = '23514';
  END IF;
  IF NEW.whatsapp_config_id IS NULL THEN
    SELECT w.id INTO NEW.whatsapp_config_id FROM public.whatsapp_config w
      WHERE w.account_id = NEW.account_id ORDER BY w.created_at, w.id LIMIT 1;
  END IF;
  IF NEW.whatsapp_config_id IS NOT NULL THEN
    SELECT w.account_id INTO line_account FROM public.whatsapp_config w WHERE w.id = NEW.whatsapp_config_id;
    IF line_account IS DISTINCT FROM NEW.account_id THEN
      RAISE EXCEPTION 'WhatsApp line does not belong to this account' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.set_conversation_whatsapp_line() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER conversations_set_whatsapp_line
BEFORE INSERT OR UPDATE OF account_id, whatsapp_config_id ON public.conversations
FOR EACH ROW EXECUTE FUNCTION public.set_conversation_whatsapp_line();

-- One thread per contact AND business line. Phone ownership stays globally unique.
DROP INDEX public.idx_conversations_account_contact;
CREATE UNIQUE INDEX idx_conversations_account_contact_line
  ON public.conversations(account_id, contact_id, COALESCE(whatsapp_config_id, '00000000-0000-0000-0000-000000000000'::uuid));
ALTER TABLE public.whatsapp_config DROP CONSTRAINT whatsapp_config_account_id_key;

-- The old maintenance function merges by contact alone and is unsafe with two lines.
-- No application code calls this obsolete maintenance function.
DROP FUNCTION IF EXISTS public.merge_duplicate_conversations();
-- Active flows must also stay on the conversation that started them.
DROP INDEX public.idx_one_active_run_per_contact;
CREATE UNIQUE INDEX idx_one_active_run_per_contact ON public.flow_runs
  (account_id, contact_id, COALESCE(conversation_id, contact_id)) WHERE status = 'active';
NOTIFY pgrst, 'reload schema';
