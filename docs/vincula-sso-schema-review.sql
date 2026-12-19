-- REVIEW DRAFT ONLY. Supabase CLI is unavailable on this machine.
-- Apply only after review. No existing CRM profiles or operational data are moved.
BEGIN;
CREATE SCHEMA IF NOT EXISTS vincula_private;
REVOKE ALL ON SCHEMA vincula_private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS vincula_private.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_key text UNIQUE NOT NULL CHECK (workspace_key ~ '^[a-f0-9]{64}$'),
  owner_subject text NOT NULL CHECK (owner_subject ~ '^[a-f0-9]{64}$'),
  account_id uuid UNIQUE REFERENCES public.accounts(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS vincula_private.members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES vincula_private.tenants(id) ON DELETE CASCADE,
  subject_key text NOT NULL CHECK (subject_key ~ '^[a-f0-9]{64}$'),
  user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('owner','admin')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','provisioning','active','disabled')),
  marker uuid NOT NULL DEFAULT gen_random_uuid(),
  alias text UNIQUE NOT NULL,
  is_seed boolean NOT NULL DEFAULT false,
  lease uuid,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,subject_key)
);
CREATE TABLE IF NOT EXISTS vincula_private.grants (
  jti uuid PRIMARY KEY,
  kind text NOT NULL DEFAULT 'launch' CHECK (kind IN ('launch','revoke')),
  member_id uuid REFERENCES vincula_private.members(id) ON DELETE CASCADE,
  actor_key text NOT NULL CHECK (actor_key ~ '^[a-f0-9]{64}$'),
  ticket_hash text UNIQUE CHECK (ticket_hash ~ '^[a-f0-9]{64}$'),
  challenge_hash text CHECK (challenge_hash ~ '^[a-f0-9]{64}$'),
  parent_origin text CHECK (parent_origin IN ('https://vincula.vip','https://costos-y-proformas-ec.gptzecay.chatgpt.site')),
  return_path text,
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  gate_hash text UNIQUE CHECK (gate_hash ~ '^[a-f0-9]{64}$'),
  gate_expires_at timestamptz,
  revoked_at timestamptz,
  CHECK (kind='revoke' OR (member_id IS NOT NULL AND ticket_hash IS NOT NULL AND challenge_hash IS NOT NULL AND parent_origin IS NOT NULL AND return_path IS NOT NULL)),
  CHECK (expires_at <= issued_at + interval '60 seconds')
);
CREATE INDEX IF NOT EXISTS vincula_grants_actor ON vincula_private.grants(actor_key,issued_at);
ALTER TABLE vincula_private.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE vincula_private.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE vincula_private.grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA vincula_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA vincula_private TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA vincula_private TO service_role;

-- Preserve the verified master account and its existing history exactly.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.accounts a JOIN public.profiles p ON p.account_id=a.id
   WHERE a.id='9bcc9e00-3dba-44d3-ac18-b5a4a280a6f1' AND a.owner_user_id='3cc4bcf3-b967-499b-be56-8aedc9f5ed1d'
     AND p.user_id=a.owner_user_id AND p.account_role='owner') THEN
   RAISE EXCEPTION 'Verified master binding missing';
 END IF;
END $$;
INSERT INTO vincula_private.tenants(workspace_key,owner_subject,account_id,status)
 VALUES ('4ca5b553b0e45fc2d3e0e1df2d2e64f70d1b5ecdbd7f343216eb0a118e44a08b',
 '55ad7cad122cadae92f9fb254be47684f9921151412d882956fe72776ae30b18','9bcc9e00-3dba-44d3-ac18-b5a4a280a6f1','active') ON CONFLICT DO NOTHING;
INSERT INTO vincula_private.members(tenant_id,subject_key,user_id,role,status,alias,is_seed)
 SELECT id,owner_subject,'3cc4bcf3-b967-499b-be56-8aedc9f5ed1d','owner','active','master-seed@sso.vincula.vip',true
 FROM vincula_private.tenants WHERE workspace_key='4ca5b553b0e45fc2d3e0e1df2d2e64f70d1b5ecdbd7f343216eb0a118e44a08b'
 AND account_id='9bcc9e00-3dba-44d3-ac18-b5a4a280a6f1' ON CONFLICT DO NOTHING;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM vincula_private.tenants t JOIN vincula_private.members m ON m.tenant_id=t.id
 WHERE t.workspace_key='4ca5b553b0e45fc2d3e0e1df2d2e64f70d1b5ecdbd7f343216eb0a118e44a08b'
 AND t.owner_subject='55ad7cad122cadae92f9fb254be47684f9921151412d882956fe72776ae30b18'
 AND t.account_id='9bcc9e00-3dba-44d3-ac18-b5a4a280a6f1' AND t.status='active'
 AND m.subject_key=t.owner_subject AND m.user_id='3cc4bcf3-b967-499b-be56-8aedc9f5ed1d'
 AND m.role='owner' AND m.status='active' AND m.is_seed) THEN RAISE EXCEPTION 'Conflicting master seed'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.vincula_sso_reserve(p_workspace_key text,p_owner_subject text,p_subject_key text,p_role text,p_workspace_name text,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t vincula_private.tenants; m vincula_private.members; u uuid; metadata jsonb; mid uuid;
BEGIN
 IF p_workspace_key !~ '^[a-f0-9]{64}$' OR p_owner_subject !~ '^[a-f0-9]{64}$' OR p_subject_key !~ '^[a-f0-9]{64}$'
 OR p_role NOT IN ('owner','admin') OR (p_subject_key=p_owner_subject)<>(p_role='owner') THEN RAISE EXCEPTION 'Invalid identity'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('vincula.tenant.'||p_workspace_key,0));
 INSERT INTO vincula_private.tenants(workspace_key,owner_subject) VALUES(p_workspace_key,p_owner_subject) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT t FROM vincula_private.tenants WHERE workspace_key=p_workspace_key FOR UPDATE;
 IF t.owner_subject<>p_owner_subject OR t.status='disabled' THEN RAISE EXCEPTION 'Tenant unavailable'; END IF;
 IF p_role='admin' AND (t.account_id IS NULL OR NOT EXISTS(SELECT 1 FROM vincula_private.members WHERE tenant_id=t.id AND subject_key=p_owner_subject AND status='active' AND role='owner')) THEN RAISE EXCEPTION 'Owner must be provisioned first'; END IF;
 mid:=gen_random_uuid();
 INSERT INTO vincula_private.members(id,tenant_id,subject_key,role,alias)
 VALUES(mid,t.id,p_subject_key,p_role,'crm-'||mid::text||'@sso.vincula.vip') ON CONFLICT(tenant_id,subject_key) DO NOTHING;
 SELECT * INTO STRICT m FROM vincula_private.members WHERE tenant_id=t.id AND subject_key=p_subject_key FOR UPDATE;
 IF m.status='disabled' OR m.role<>p_role THEN RAISE EXCEPTION 'Member unavailable'; END IF;
 IF m.status='active' THEN
   IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE user_id=m.user_id AND account_id=t.account_id AND account_role::text=m.role) THEN RAISE EXCEPTION 'Member account mismatch'; END IF;
 ELSE
   IF m.status='provisioning' AND m.lease_expires_at>now() AND m.lease<>p_lease THEN RETURN jsonb_build_object('busy',true); END IF;
   -- An interrupted create can be recovered only through our private opaque alias
   -- AND its server-owned metadata marker. Real email addresses are never linked.
   SELECT id,raw_app_meta_data INTO u,metadata FROM auth.users WHERE email=m.alias;
   IF u IS NOT NULL AND (metadata->'vincula_sso'->>'member_id' IS DISTINCT FROM m.id::text OR metadata->'vincula_sso'->>'marker' IS DISTINCT FROM m.marker::text
       OR metadata->'vincula_sso'->>'tenant_id' IS DISTINCT FROM t.id::text OR metadata->'vincula_sso'->>'subject_key' IS DISTINCT FROM m.subject_key) THEN RAISE EXCEPTION 'Provisioning identity collision'; END IF;
   UPDATE vincula_private.members SET lease=p_lease,lease_expires_at=now()+interval '90 seconds',status='provisioning' WHERE id=m.id RETURNING * INTO m;
 END IF;
 RETURN to_jsonb(m)||jsonb_build_object('account_id',t.account_id,'workspace_key',t.workspace_key,'recovery_user_id',u);
END $$;

CREATE OR REPLACE FUNCTION public.vincula_sso_finish(p_member_id uuid,p_lease uuid,p_user_id uuid,p_workspace_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t vincula_private.tenants; m vincula_private.members; p public.profiles; a public.accounts; u auth.users; r record; occupied boolean;
BEGIN
 SELECT * INTO STRICT m FROM vincula_private.members WHERE id=p_member_id;
 PERFORM pg_advisory_xact_lock(hashtextextended('vincula.tenant.'||(SELECT workspace_key FROM vincula_private.tenants WHERE id=m.tenant_id),0));
 SELECT * INTO STRICT t FROM vincula_private.tenants WHERE id=m.tenant_id FOR UPDATE;
 SELECT * INTO STRICT m FROM vincula_private.members WHERE id=p_member_id FOR UPDATE;
 IF t.status='disabled' OR m.status<>'provisioning' OR m.lease IS DISTINCT FROM p_lease OR m.lease_expires_at<=now() THEN RAISE EXCEPTION 'Provisioning lease expired'; END IF;
 SELECT * INTO STRICT u FROM auth.users WHERE id=p_user_id;
 IF u.email IS DISTINCT FROM m.alias OR u.raw_app_meta_data->'vincula_sso'->>'member_id' IS DISTINCT FROM m.id::text
 OR u.raw_app_meta_data->'vincula_sso'->>'marker' IS DISTINCT FROM m.marker::text OR u.raw_app_meta_data->'vincula_sso'->>'tenant_id' IS DISTINCT FROM t.id::text
 OR u.raw_app_meta_data->'vincula_sso'->>'subject_key' IS DISTINCT FROM m.subject_key THEN RAISE EXCEPTION 'Unmanaged user cannot be bound'; END IF;
 SELECT * INTO STRICT p FROM public.profiles WHERE user_id=p_user_id FOR UPDATE;
 SELECT * INTO STRICT a FROM public.accounts WHERE id=p.account_id FOR UPDATE;
 IF a.owner_user_id<>p_user_id OR p.account_role<>'owner' OR EXISTS(SELECT 1 FROM public.profiles WHERE account_id=a.id AND user_id<>p_user_id)
 OR EXISTS(SELECT 1 FROM vincula_private.members WHERE user_id=p_user_id AND id<>m.id) THEN RAISE EXCEPTION 'Only a fresh managed account can be bound'; END IF;
 -- Fail closed for ANY operational account-scoped table, including future tables.
 FOR r IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables tb ON tb.table_schema=c.table_schema AND tb.table_name=c.table_name
   WHERE c.table_schema='public' AND c.column_name='account_id' AND tb.table_type='BASE TABLE' AND c.table_name<>'profiles' LOOP
   EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE account_id=$1)',r.table_name) INTO occupied USING a.id;
   IF occupied THEN RAISE EXCEPTION 'Managed staging account is not empty'; END IF;
 END LOOP;
 IF t.account_id IS NULL THEN
   IF m.subject_key<>t.owner_subject OR m.role<>'owner' THEN RAISE EXCEPTION 'Logical owner required'; END IF;
   UPDATE vincula_private.tenants SET account_id=a.id,status='active' WHERE id=t.id RETURNING * INTO t;
   UPDATE public.accounts SET name=left(p_workspace_name,120) WHERE id=a.id;
 ELSE
   IF m.role<>'admin' OR m.subject_key=t.owner_subject THEN RAISE EXCEPTION 'Owner cannot move accounts'; END IF;
   UPDATE public.profiles SET account_id=t.account_id,account_role='admin' WHERE user_id=p_user_id;
   DELETE FROM public.accounts WHERE id=a.id;
 END IF;
 UPDATE vincula_private.members SET user_id=p_user_id,status='active',lease=NULL,lease_expires_at=NULL WHERE id=m.id RETURNING * INTO m;
 RETURN to_jsonb(m)||jsonb_build_object('account_id',t.account_id,'workspace_key',t.workspace_key);
END $$;

CREATE OR REPLACE FUNCTION public.vincula_sso_tenant_account(p_workspace_key text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT account_id FROM vincula_private.tenants WHERE workspace_key=p_workspace_key AND status='active'
$$;

CREATE OR REPLACE FUNCTION public.vincula_sso_create_grant(p_jti uuid,p_member_id uuid,p_ticket_hash text,p_challenge_hash text,p_parent_origin text,p_return_path text,p_actor_key text,p_issued_at timestamptz,p_expires_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('vincula.actor.'||p_actor_key,0));
 IF p_expires_at<=now() OR p_issued_at>now()+interval '5 seconds' OR p_expires_at>p_issued_at+interval '60 seconds'
 OR EXISTS(SELECT 1 FROM vincula_private.grants WHERE actor_key=p_actor_key AND kind='revoke' AND issued_at>=p_issued_at)
 OR NOT EXISTS(SELECT 1 FROM vincula_private.members m JOIN vincula_private.tenants t ON t.id=m.tenant_id JOIN public.profiles p ON p.user_id=m.user_id
   WHERE m.id=p_member_id AND m.status='active' AND t.status='active' AND p.account_id=t.account_id AND p.account_role::text=m.role)
 THEN RAISE EXCEPTION 'Grant unavailable'; END IF;
 INSERT INTO vincula_private.grants(jti,member_id,actor_key,ticket_hash,challenge_hash,parent_origin,return_path,issued_at,expires_at)
 VALUES(p_jti,p_member_id,p_actor_key,p_ticket_hash,p_challenge_hash,p_parent_origin,p_return_path,p_issued_at,p_expires_at);
END $$;

CREATE OR REPLACE FUNCTION public.vincula_sso_consume(p_ticket_hash text,p_challenge_hash text,p_parent_origin text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE g vincula_private.grants; m vincula_private.members; t vincula_private.tenants;
BEGIN
 UPDATE vincula_private.grants SET consumed_at=now() WHERE kind='launch' AND ticket_hash=p_ticket_hash AND challenge_hash=p_challenge_hash
 AND parent_origin=p_parent_origin AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>now() RETURNING * INTO g;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO STRICT m FROM vincula_private.members WHERE id=g.member_id;
 SELECT * INTO STRICT t FROM vincula_private.tenants WHERE id=m.tenant_id;
 IF m.status<>'active' OR t.status<>'active' OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE user_id=m.user_id AND account_id=t.account_id AND account_role::text=m.role) THEN RAISE EXCEPTION 'Member unavailable'; END IF;
 RETURN to_jsonb(g)||jsonb_build_object('user_id',m.user_id,'account_id',t.account_id,'tenant_id',t.id,'is_seed',m.is_seed,'marker',m.marker,'subject_key',m.subject_key,'role',m.role);
END $$;

CREATE OR REPLACE FUNCTION public.vincula_sso_activate(p_jti uuid,p_gate_hash text,p_user_id uuid,p_expires_at timestamptz)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result timestamptz;
BEGIN
 IF p_expires_at>now()+interval '12 hours' OR p_expires_at<=now() THEN RAISE EXCEPTION 'Invalid gate lifetime'; END IF;
 UPDATE vincula_private.grants g SET gate_hash=p_gate_hash,gate_expires_at=p_expires_at FROM vincula_private.members m,vincula_private.tenants t,public.profiles p
 WHERE g.jti=p_jti AND g.kind='launch' AND g.consumed_at IS NOT NULL AND g.expires_at>now() AND g.revoked_at IS NULL AND g.gate_hash IS NULL
 AND m.id=g.member_id AND m.user_id=p_user_id AND m.status='active' AND t.id=m.tenant_id AND t.status='active'
 AND p.user_id=p_user_id AND p.account_id=t.account_id AND p.account_role::text=m.role RETURNING g.gate_expires_at INTO result;
 IF result IS NULL THEN RAISE EXCEPTION 'Gate unavailable'; END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.vincula_sso_gate(p_gate_hash text,p_user_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('account_id',t.account_id,'member_id',m.id,'tenant_id',t.id,'expires_at',g.gate_expires_at,'parent_origin',g.parent_origin)
 FROM vincula_private.grants g JOIN vincula_private.members m ON m.id=g.member_id JOIN vincula_private.tenants t ON t.id=m.tenant_id
 JOIN public.profiles p ON p.user_id=m.user_id WHERE g.gate_hash=p_gate_hash AND g.kind='launch' AND g.revoked_at IS NULL AND g.consumed_at IS NOT NULL
 AND g.gate_expires_at>now() AND m.user_id=p_user_id AND m.status='active' AND t.status='active' AND p.account_id=t.account_id AND p.account_role::text=m.role
$$;

CREATE OR REPLACE FUNCTION public.vincula_sso_revoke(p_actor_key text,p_request_id uuid,p_issued_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('vincula.actor.'||p_actor_key,0));
 INSERT INTO vincula_private.grants(jti,kind,actor_key,issued_at,expires_at,revoked_at)
 VALUES(p_request_id,'revoke',p_actor_key,p_issued_at,p_issued_at,now()) ON CONFLICT(jti) DO NOTHING;
 UPDATE vincula_private.grants SET revoked_at=now() WHERE actor_key=p_actor_key AND kind='launch' AND revoked_at IS NULL AND issued_at<=p_issued_at;
END $$;

DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT oid::regprocedure signature FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'vincula_sso_%' LOOP
  EXECUTE format('ALTER FUNCTION %s OWNER TO postgres',f.signature);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated',f.signature);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.signature);
 END LOOP;
END $$;
COMMIT;
