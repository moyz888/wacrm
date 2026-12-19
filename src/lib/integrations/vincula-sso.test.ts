import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { assertManagedUser, authenticateSso, consumeSso, hash, launchSso, MASTER_ACCOUNT, MASTER_SUBJECT, MASTER_USER, MASTER_WORKSPACE, parseConsume, parseLaunch, parseRevoke, SSO_NONCE_PREFIX, type LaunchInput, type SsoMember } from './vincula-sso';

const now = 1_798_000_000_000, secret = 'test-sso-secret-at-least-thirty-two-characters';
const channel = 'cc3fbc5d-7cc5-4a18-b514-de35fd3d9462';
const input: LaunchInput = { issuer: 'https://vincula.vip', audience: 'vincula-crm', workspaceKey: MASTER_WORKSPACE,
  ownerSubject: MASTER_SUBJECT, subjectKey: MASTER_SUBJECT, actorKey: 'a'.repeat(64), role: 'owner', workspaceName: 'Vincula', displayName: 'Master',
  parentOrigin: 'https://vincula.vip', returnPath: '/inbox', requestId: channel, issuedAt: now, expiresAt: now + 60_000, challenge: 'b'.repeat(64) };
afterEach(() => vi.unstubAllEnvs());
function sign(raw: string, context: string, time = String(now), key = secret) { return 'sha256=' + createHmac('sha256', key).update(context + time + '\n' + raw).digest('hex'); }

describe('SSO signed protocol', () => {
  it('binds raw bytes, timestamp, secret and purpose separately', () => {
    const raw = JSON.stringify(input), context = 'vincula.crm.sso.v1\n';
    expect(() => authenticateSso(raw, String(now), sign(raw, context), context, secret, now)).not.toThrow();
    for (const context of ['vincula.crm.links.v1\n','vincula.crm.sso.revoke.v1\n']) {
      expect(() => authenticateSso(raw, String(now), sign(raw, context), 'vincula.crm.sso.v1\n', secret, now)).toThrow();
    }
    expect(() => authenticateSso(raw + ' ', String(now), sign(raw, context), context, secret, now)).toThrow();
    expect(() => authenticateSso(raw, String(now), sign(raw, context), context, secret, now + 120_001)).toThrow();
    expect(() => authenticateSso(raw, String(now), sign(raw, context), context, '', now)).toThrow();
  });
  it('supports an explicit dedicated override and the existing server-secret fallback', () => {
    const raw = '{}', context = 'vincula.crm.sso.v1\n', time = String(Date.now());
    vi.stubEnv('VINCULA_SSO_SECRET', ''); vi.stubEnv('META_APP_SECRET', secret);
    expect(() => authenticateSso(raw, time, sign(raw, context, time), context)).not.toThrow();
    vi.stubEnv('VINCULA_SSO_SECRET', 'dedicated-new-secret-at-least-thirty-two-characters');
    expect(() => authenticateSso(raw, time, sign(raw, context, time), context)).toThrow();
  });
  it('rejects wrong issuer, origin, role, redirect, extra fields, stale body and long lifetime', () => {
    expect(parseLaunch(JSON.stringify(input), now)).toEqual(input);
    for (const extra of [{ issuer: 'https://evil.test' }, { parentOrigin: 'https://vincula.vip.evil.test' },
      { role: 'admin' }, { returnPath: '//evil.test' }, { returnPath: '/inbox?c=bad' }, { email: 'real@person.test' },
      { workspaceKey: 'short' }, { expiresAt: now }, { issuedAt: now + 5001 }, { expiresAt: now + 60_001 }]) {
      expect(() => parseLaunch(JSON.stringify({ ...input, ...extra }), now)).toThrow();
    }
    expect(parseRevoke(JSON.stringify({ actorKey: input.actorKey, requestId: input.requestId, issuedAt: now, expiresAt: now + 60_000 }), now).actorKey).toBe(input.actorKey);
  });
  it('requires a matching host-only browser nonce and exact parent origin', () => {
    const raw = new URLSearchParams({ ticket: 't'.repeat(43), challenge: input.challenge }).toString();
    const cookie = SSO_NONCE_PREFIX + channel + '=' + input.challenge;
    expect(parseConsume(raw, cookie, input.parentOrigin).channel).toBe(channel);
    for (const [cookieValue, origin] of [[cookie, 'https://evil.test'], [cookie.replace(input.challenge, 'c'.repeat(64)), input.parentOrigin], ['', input.parentOrigin]]) {
      expect(() => parseConsume(raw, cookieValue, origin)).toThrow();
    }
    expect(() => parseConsume(raw + '&ticket=' + 't'.repeat(43), cookie, input.parentOrigin)).toThrow();
  });
});

const seed: SsoMember = { id: channel, tenant_id: 'tenant', subject_key: MASTER_SUBJECT, user_id: MASTER_USER, role: 'owner', status: 'active', marker: 'marker', alias: 'master-seed@sso.vincula.vip', is_seed: true, account_id: MASTER_ACCOUNT, workspace_key: MASTER_WORKSPACE };
const user = { id: MASTER_USER, email: 'existing-master@private.test', app_metadata: {} } as User;
describe('managed identities and tenant provisioning', () => {
  it('accepts only the exact fixed master seed or an owned server metadata marker', () => {
    expect(() => assertManagedUser(user, seed, MASTER_WORKSPACE)).not.toThrow();
    expect(() => assertManagedUser(user, { ...seed, account_id: 'another' })).toThrow();
    const managed = { ...seed, is_seed: false };
    expect(() => assertManagedUser(user, managed)).toThrow();
    expect(() => assertManagedUser({ ...user, app_metadata: { vincula_sso: { member_id: managed.id, tenant_id: managed.tenant_id, marker: managed.marker, subject_key: managed.subject_key } } }, managed)).not.toThrow();
  });
  it('preserves the seeded account and stores only a ticket hash with a unique request ID', async () => {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const createUser = vi.fn();
    const db = { rpc: vi.fn(async (name, args) => { calls.push({ name, args }); return { data: name === 'vincula_sso_reserve' ? seed : null, error: null }; }),
      auth: { admin: { createUser, getUserById: vi.fn(async () => ({ data: { user }, error: null })) } } } as unknown as SupabaseClient;
    const result = await launchSso(db, { ...input, issuedAt: Date.now(), expiresAt: Date.now() + 60_000 });
    expect(createUser).not.toHaveBeenCalled();
    expect(result.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const grant = calls.find(call => call.name === 'vincula_sso_create_grant')!;
    expect(grant.args.p_ticket_hash).toBe(hash(result.ticket));
    expect(JSON.stringify(calls)).not.toContain(result.ticket);
    expect(grant.args.p_member_id).toBe(seed.id);
  });
  it('provisions a logical owner before a different master/admin on a new tenant', async () => {
    const roles: string[] = [], created: Record<string, unknown>[] = [], users = new Map<string, User>(), members = new Map<string, SsoMember>();
    const db = { rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === 'vincula_sso_reserve') {
        roles.push(String(args.p_role));
        const subject = String(args.p_subject_key), old = members.get(subject);
        const member = old || { ...seed, id: subject.slice(0, 8), user_id: null, subject_key: subject, role: args.p_role, status: 'provisioning', is_seed: false, alias: subject + '@sso.vincula.vip', account_id: null } as SsoMember;
        members.set(subject, member); return { data: member, error: null };
      }
      if (name === 'vincula_sso_finish') {
        const member = [...members.values()].find(value => value.id === args.p_member_id)!;
        Object.assign(member, { user_id: args.p_user_id, status: 'active', account_id: 'new-tenant-account' });
        return { data: member, error: null };
      }
      return { data: null, error: null };
    }), auth: { admin: {
      createUser: vi.fn(async (attributes: Record<string, unknown>) => {
        created.push(attributes); const id = 'managed-' + created.length;
        const value = { id, email: attributes.email, app_metadata: attributes.app_metadata } as User; users.set(id, value);
        return { data: { user: value }, error: null };
      }), getUserById: vi.fn(async (id: string) => ({ data: { user: users.get(id) }, error: null })),
    } } } as unknown as SupabaseClient;
    await launchSso(db, { ...input, workspaceKey: 'c'.repeat(64), ownerSubject: 'd'.repeat(64), subjectKey: MASTER_SUBJECT, role: 'admin' });
    expect(roles).toEqual(['owner','admin']);
    expect(created).toHaveLength(2);
    expect(created.every(value => value.email_confirm === true && !('password' in value) && String(value.email).endsWith('@sso.vincula.vip'))).toBe(true);
  });
  it('returns a retryable conflict for a competing provisioning lease instead of creating a second identity', async () => {
    const createUser = vi.fn();
    const db = { rpc: async () => ({ data: { busy: true }, error: null }), auth: { admin: { createUser } } } as unknown as SupabaseClient;
    await expect(launchSso(db, input)).rejects.toMatchObject({ status: 409 });
    expect(createUser).not.toHaveBeenCalled();
  });
});

describe('single-use consume and account-bound session', () => {
  function harness(options: { replay?: boolean; profileAccount?: string; wrongUser?: boolean } = {}) {
    const grant = { jti: channel, member_id: seed.id, user_id: seed.user_id, tenant_id: seed.tenant_id, account_id: seed.account_id,
      marker: seed.marker, subject_key: seed.subject_key, is_seed: true, parent_origin: input.parentOrigin, return_path: '/inbox', role: 'owner' };
    const calls: string[] = [];
    const generateLink = vi.fn(async () => ({ data: { user, properties: { hashed_token: 'server-only-otp-hash' } }, error: null }));
    const db = { rpc: vi.fn(async (name: string) => { calls.push(name); return { data: name === 'vincula_sso_consume' ? (options.replay ? null : grant) : new Date(Date.now() + 43_200_000).toISOString(), error: null }; }),
      auth: { admin: { getUserById: async () => ({ data: { user }, error: null }), generateLink } } } as unknown as SupabaseClient;
    const signOut = vi.fn();
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { account_id: options.profileAccount || MASTER_ACCOUNT, account_role: 'owner' }, error: null }) };
    const verifyOtp = vi.fn(async () => ({ data: { user: options.wrongUser ? { ...user, id: 'wrong-user' } : user, session: { access_token: 'not-returned-to-parent' } }, error: null }));
    const session = { auth: { verifyOtp, signOut }, from: () => query } as unknown as SupabaseClient;
    return { db, session, generateLink, verifyOtp, signOut, calls };
  }
  const consume = { ticket: 't'.repeat(43), challenge: input.challenge, parentOrigin: input.parentOrigin, nonceName: SSO_NONCE_PREFIX + channel, channel };
  it('consumes atomically before generating and verifying a server-only magic link', async () => {
    const h = harness();
    const result = await consumeSso(h.db, h.session, consume);
    expect(h.calls).toEqual(['vincula_sso_consume','vincula_sso_activate']);
    expect(h.generateLink).toHaveBeenCalledWith({ type: 'magiclink', email: user.email });
    expect(h.verifyOtp).toHaveBeenCalledWith({ token_hash: 'server-only-otp-hash', type: 'email' });
    expect(result.gate).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(result)).not.toContain('access_token');
  });
  it('does not generate a login on replay or expired/invalid grants', async () => {
    const h = harness({ replay: true });
    await expect(consumeSso(h.db, h.session, consume)).rejects.toMatchObject({ status: 403 });
    expect(h.generateLink).not.toHaveBeenCalled();
  });
  it.each([{ profileAccount: 'another-tenant' }, { wrongUser: true }])('rejects a mismatched user/profile and clears the new local session: %j', async options => {
    const h = harness(options);
    await expect(consumeSso(h.db, h.session, consume)).rejects.toMatchObject({ status: 403 });
    expect(h.calls).toEqual(['vincula_sso_consume']);
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});
