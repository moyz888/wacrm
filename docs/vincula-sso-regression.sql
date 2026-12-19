-- Optional service-role/Postgres regression check after applying reviewed SSO SQL.
-- All test rows and writes roll back. Existing profiles/auth/account data are not changed.
BEGIN;
DO $$
DECLARE member uuid; actor text:=repeat('e',64); old_id uuid:=gen_random_uuid(); new_id uuid:=gen_random_uuid(); logout_id uuid:=gen_random_uuid(); cutoff timestamptz:=now()-interval '10 seconds';
BEGIN
 SELECT m.id INTO STRICT member FROM vincula_private.members m JOIN vincula_private.tenants t ON t.id=m.tenant_id
 WHERE t.workspace_key='4ca5b553b0e45fc2d3e0e1df2d2e64f70d1b5ecdbd7f343216eb0a118e44a08b' AND m.is_seed;
 INSERT INTO vincula_private.grants(jti,member_id,actor_key,ticket_hash,challenge_hash,parent_origin,return_path,issued_at,expires_at)
 VALUES(old_id,member,actor,repeat('1',64),repeat('2',64),'https://vincula.vip','/inbox',cutoff-interval '1 second',cutoff+interval '59 seconds'),
 (new_id,member,actor,repeat('3',64),repeat('4',64),'https://vincula.vip','/inbox',cutoff+interval '1 second',cutoff+interval '60 seconds');
 PERFORM public.vincula_sso_revoke(actor,logout_id,cutoff);
 PERFORM public.vincula_sso_revoke(actor,logout_id,cutoff);
 IF NOT EXISTS(SELECT 1 FROM vincula_private.grants WHERE jti=old_id AND revoked_at IS NOT NULL)
 OR EXISTS(SELECT 1 FROM vincula_private.grants WHERE jti=new_id AND revoked_at IS NOT NULL) THEN RAISE EXCEPTION 'Logout ordering/replay regression'; END IF;
 IF public.vincula_sso_consume(repeat('1',64),repeat('2',64),'https://vincula.vip') IS NOT NULL THEN RAISE EXCEPTION 'Revoked ticket consumed'; END IF;
 IF public.vincula_sso_consume(repeat('3',64),repeat('4',64),'https://evil.example') IS NOT NULL THEN RAISE EXCEPTION 'Wrong origin accepted'; END IF;
 IF public.vincula_sso_consume(repeat('3',64),repeat('4',64),'https://vincula.vip') IS NULL THEN RAISE EXCEPTION 'Fresh ticket unavailable'; END IF;
 IF public.vincula_sso_consume(repeat('3',64),repeat('4',64),'https://vincula.vip') IS NOT NULL THEN RAISE EXCEPTION 'Ticket replay accepted'; END IF;
END $$;
ROLLBACK;
