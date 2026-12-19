import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { safeInboxReturnPath } from '@/lib/inbox/deep-link';

export const CRM_ORIGIN = 'https://crm.vincula.vip';
export const VINCULA_ORIGINS = ['https://vincula.vip', 'https://costos-y-proformas-ec.gptzecay.chatgpt.site'] as const;
export const SSO_GATE_COOKIE = '__Host-vincula-crm-gate';
export const SSO_CONTEXT_COOKIE = '__Host-vincula-crm-context';
export const SSO_NONCE_PREFIX = '__Host-vincula-crm-nonce-';
export const SSO_GATE_SECONDS = 43_200;
export const MASTER_WORKSPACE = '4ca5b553b0e45fc2d3e0e1df2d2e64f70d1b5ecdbd7f343216eb0a118e44a08b';
export const MASTER_SUBJECT = '55ad7cad122cadae92f9fb254be47684f9921151412d882956fe72776ae30b18';
export const MASTER_ACCOUNT = '9bcc9e00-3dba-44d3-ac18-b5a4a280a6f1';
export const MASTER_USER = '3cc4bcf3-b967-499b-be56-8aedc9f5ed1d';
export const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const HEX = /^[a-f0-9]{64}$/;
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const opaque = () => randomBytes(32).toString('base64url');
export const allowedParent = (value: unknown): value is string => typeof value === 'string' && (VINCULA_ORIGINS as readonly string[]).includes(value);
export const safeReturn = (value: unknown) => value === '/inbox' ? '/inbox' : typeof value === 'string' ? safeInboxReturnPath(value) : null;

export class SsoError extends Error {
  constructor(readonly status: number, message = 'Vincula session unavailable') { super(message); }
}

export function authenticateSso(raw: string, timestamp: string | null, signature: string | null, context: string, secret = process.env.VINCULA_SSO_SECRET || process.env.META_APP_SECRET, now = Date.now()) {
  if (!secret || secret.length < 32) throw new SsoError(503);
  if (!timestamp || !/^\d{13}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 120_000 || !signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) throw new SsoError(401);
  const expected = createHmac('sha256', secret).update(context + timestamp + '\n' + raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) throw new SsoError(401);
}

export interface LaunchInput {
  issuer: 'https://vincula.vip'; audience: 'vincula-crm'; workspaceKey: string; ownerSubject: string;
  subjectKey: string; actorKey: string; role: 'owner' | 'admin'; workspaceName: string; displayName: string;
  parentOrigin: string; returnPath: string; requestId: string; issuedAt: number; expiresAt: number; challenge: string;
}
function object(raw: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new SsoError(400); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SsoError(400);
  return value as Record<string, unknown>;
}
function exactKeys(value: Record<string, unknown>, keys: string[]) {
  if (Object.keys(value).length !== keys.length || keys.some(key => !(key in value))) throw new SsoError(400);
}
function validLifetime(value: Record<string, unknown>, now: number) {
  if (typeof value.issuedAt !== 'number' || typeof value.expiresAt !== 'number' ||
    !Number.isSafeInteger(value.issuedAt) || !Number.isSafeInteger(value.expiresAt) || value.issuedAt > now + 5_000 ||
    value.expiresAt <= now || value.expiresAt <= value.issuedAt || value.expiresAt > value.issuedAt + 60_000) throw new SsoError(400);
}
export function parseLaunch(raw: string, now = Date.now()): LaunchInput {
  const value = object(raw);
  exactKeys(value, ['issuer','audience','workspaceKey','ownerSubject','subjectKey','actorKey','role','workspaceName','displayName','parentOrigin','returnPath','requestId','issuedAt','expiresAt','challenge']);
  validLifetime(value, now);
  if (value.issuer !== 'https://vincula.vip' || value.audience !== 'vincula-crm' ||
    !['workspaceKey','ownerSubject','subjectKey','actorKey','challenge'].every(key => typeof value[key] === 'string' && HEX.test(value[key] as string)) ||
    (value.role !== 'owner' && value.role !== 'admin') || ((value.subjectKey === value.ownerSubject) !== (value.role === 'owner')) ||
    typeof value.workspaceName !== 'string' || !value.workspaceName.trim() || value.workspaceName.length > 120 ||
    typeof value.displayName !== 'string' || !value.displayName.trim() || value.displayName.length > 120 ||
    !allowedParent(value.parentOrigin) || !safeReturn(value.returnPath) || typeof value.requestId !== 'string' || !UUID.test(value.requestId)) throw new SsoError(400);
  return { ...value, returnPath: safeReturn(value.returnPath)! } as unknown as LaunchInput;
}
export function parseRevoke(raw: string, now = Date.now()) {
  const value = object(raw);
  exactKeys(value, ['actorKey','requestId','issuedAt','expiresAt']);
  validLifetime(value, now);
  if (typeof value.actorKey !== 'string' || !HEX.test(value.actorKey) || typeof value.requestId !== 'string' || !UUID.test(value.requestId)) throw new SsoError(400);
  return value as unknown as { actorKey: string; requestId: string; issuedAt: number; expiresAt: number };
}

export interface SsoMember {
  id: string; tenant_id: string; subject_key: string; user_id: string | null; role: 'owner'|'admin';
  status: string; marker: string; alias: string; is_seed: boolean; account_id: string | null;
  recovery_user_id?: string | null; workspace_key: string; busy?: boolean;
}
export interface ConsumedGrant {
  jti: string; member_id: string; user_id: string; account_id: string; tenant_id: string;
  marker: string; subject_key: string; is_seed: boolean; parent_origin: string; return_path: string; role: string;
}
export async function rpc<T>(db: SupabaseClient, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new SsoError(error.code === '23505' ? 409 : 503);
  return data as T;
}
export function assertManagedUser(user: User, member: Pick<SsoMember,'id'|'tenant_id'|'subject_key'|'marker'|'is_seed'|'account_id'|'user_id'>, workspaceKey?: string) {
  if (!member.user_id || user.id !== member.user_id) throw new SsoError(403);
  if (member.is_seed) {
    if (user.id !== MASTER_USER || member.account_id !== MASTER_ACCOUNT || member.subject_key !== MASTER_SUBJECT || (workspaceKey && workspaceKey !== MASTER_WORKSPACE)) throw new SsoError(403);
    return;
  }
  const marker = user.app_metadata?.vincula_sso;
  if (!marker || marker.member_id !== member.id || marker.tenant_id !== member.tenant_id || marker.marker !== member.marker || marker.subject_key !== member.subject_key) throw new SsoError(403);
}
async function provision(db: SupabaseClient, input: LaunchInput, subject: string, role: 'owner'|'admin', name: string): Promise<SsoMember> {
  const lease = randomUUID();
  let member = await rpc<SsoMember>(db, 'vincula_sso_reserve', {
    p_workspace_key: input.workspaceKey, p_owner_subject: input.ownerSubject, p_subject_key: subject,
    p_role: role, p_workspace_name: input.workspaceName, p_lease: lease,
  });
  if (!member || member.busy) throw new SsoError(409);
  if (member.status !== 'active') {
    let userId = member.recovery_user_id;
    if (!userId) {
      const { data, error } = await db.auth.admin.createUser({
        email: member.alias, email_confirm: true,
        app_metadata: { vincula_sso: { member_id: member.id, tenant_id: member.tenant_id, marker: member.marker, subject_key: member.subject_key } },
        user_metadata: { full_name: name },
      });
      if (error || !data.user) throw new SsoError(503);
      userId = data.user.id;
    }
    member = await rpc<SsoMember>(db, 'vincula_sso_finish', { p_member_id: member.id, p_lease: lease, p_user_id: userId, p_workspace_name: input.workspaceName });
  }
  if (!member.user_id || !member.account_id || member.status !== 'active') throw new SsoError(503);
  const { data, error } = await db.auth.admin.getUserById(member.user_id);
  if (error || !data.user) throw new SsoError(503);
  assertManagedUser(data.user, member, input.workspaceKey);
  return member;
}

export async function launchSso(db: SupabaseClient, input: LaunchInput) {
  // The logical tenant owner gets its own identity first, even when the master
  // is the first person opening the tenant. Never make the master its owner.
  await provision(db, input, input.ownerSubject, 'owner', input.workspaceName);
  const member = await provision(db, input, input.subjectKey, input.role, input.displayName);
  const ticket = opaque();
  await rpc(db, 'vincula_sso_create_grant', {
    p_jti: input.requestId, p_member_id: member.id, p_ticket_hash: hash(ticket), p_challenge_hash: hash(input.challenge),
    p_parent_origin: input.parentOrigin, p_return_path: input.returnPath, p_actor_key: input.actorKey,
    p_issued_at: new Date(input.issuedAt).toISOString(), p_expires_at: new Date(input.expiresAt).toISOString(),
  });
  return { ticket, expiresAt: input.expiresAt, consumeUrl: CRM_ORIGIN + '/api/integrations/vincula/sso/consume' };
}

export function cookieValues(raw: string | null) {
  return (raw || '').split(';').map(value => value.trim()).map(value => {
    const separator = value.indexOf('=');
    return separator > 0 ? [value.slice(0, separator), value.slice(separator + 1)] as const : null;
  }).filter((value): value is readonly [string,string] => !!value);
}
export function parseConsume(raw: string, cookie: string | null, origin: string | null) {
  if (!allowedParent(origin) || raw.length > 2048) throw new SsoError(403);
  const params = new URLSearchParams(raw);
  if ([...params.keys()].some(key => !['ticket','challenge'].includes(key)) || params.getAll('ticket').length !== 1 || params.getAll('challenge').length !== 1) throw new SsoError(400);
  const ticket = params.get('ticket')!, challenge = params.get('challenge')!;
  if (!/^[A-Za-z0-9_-]{43}$/.test(ticket) || !HEX.test(challenge)) throw new SsoError(400);
  const nonce = cookieValues(cookie).find(([name, value]) => name.startsWith(SSO_NONCE_PREFIX) && UUID.test(name.slice(SSO_NONCE_PREFIX.length)) && HEX.test(value) && timingSafeEqual(Buffer.from(value), Buffer.from(challenge)));
  if (!nonce) throw new SsoError(403);
  return { ticket, challenge, parentOrigin: origin, nonceName: nonce[0], channel: nonce[0].slice(SSO_NONCE_PREFIX.length) };
}

export async function consumeSso(db: SupabaseClient, session: SupabaseClient, input: ReturnType<typeof parseConsume>) {
  const grant = await rpc<ConsumedGrant | null>(db, 'vincula_sso_consume', { p_ticket_hash: hash(input.ticket), p_challenge_hash: hash(input.challenge), p_parent_origin: input.parentOrigin });
  if (!grant || !UUID.test(grant.user_id) || !safeReturn(grant.return_path) || grant.parent_origin !== input.parentOrigin) throw new SsoError(403);
  const { data: auth, error: userError } = await db.auth.admin.getUserById(grant.user_id);
  if (userError || !auth.user?.email) throw new SsoError(403);
  assertManagedUser(auth.user, { id: grant.member_id, user_id: grant.user_id, tenant_id: grant.tenant_id, marker: grant.marker, subject_key: grant.subject_key, is_seed: grant.is_seed, account_id: grant.account_id });
  const { data: link, error: linkError } = await db.auth.admin.generateLink({ type: 'magiclink', email: auth.user.email });
  if (linkError || link.user?.id !== grant.user_id || !link.properties?.hashed_token) throw new SsoError(503);
  let verified = false;
  try {
    const { data, error } = await session.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'email' });
    verified = true;
    if (error || data.user?.id !== grant.user_id || !data.session) throw new SsoError(403);
    const { data: profile, error: profileError } = await session.from('profiles').select('account_id,account_role').eq('user_id', grant.user_id).maybeSingle();
    if (profileError || profile?.account_id !== grant.account_id || profile?.account_role !== grant.role) throw new SsoError(403);
    const gate = opaque();
    const expiresAt = await rpc<string>(db, 'vincula_sso_activate', { p_jti: grant.jti, p_gate_hash: hash(gate), p_user_id: grant.user_id, p_expires_at: new Date(Date.now() + SSO_GATE_SECONDS * 1000).toISOString() });
    return { gate, expiresAt, returnPath: safeReturn(grant.return_path)! };
  } catch (error) {
    if (verified) await session.auth.signOut({ scope: 'local' });
    throw error;
  }
}
