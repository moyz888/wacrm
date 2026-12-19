import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { CONTEXT_COOKIE, GATE_COOKIE, readBrowserContext } from '@/lib/integrations/vincula-sso-browser';
const state = vi.hoisted(() => ({ user: null as { id: string } | null, data: null as unknown, error: null as unknown, authCalls: 0, rpc: vi.fn() }));
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { getUser: async () => { state.authCalls++; return { data: { user: state.user }, error: null }; } } }) }));
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ rpc: state.rpc }) }));
const { middleware } = await import('../../middleware');
const channel = 'cc3fbc5d-7cc5-4a18-b514-de35fd3d9462';
const context = { parentOrigin: 'https://vincula.vip', channel };
function request(path: string, cookies = true, host = 'crm.vincula.vip') {
 return new NextRequest('https://' + host + path, { headers: cookies ? { cookie: GATE_COOKIE + '=' + 'g'.repeat(43) + '; ' + CONTEXT_COOKIE + '=' + encodeURIComponent(JSON.stringify(context)) } : {} });
}
beforeEach(() => {
 vi.clearAllMocks(); state.user = { id: 'current-user' }; state.authCalls = 0;
 state.data = { account_id: 'mapped-account', expires_at: new Date(Date.now() + 60000).toISOString() }; state.error = null;
 state.rpc.mockImplementation(async () => ({ data: state.data, error: state.error }));
 process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
});
describe('Vincula-only interactive gate', () => {
 it('requires both a verified Supabase user and a matching active private gate', async () => {
   const allowed = await middleware(request('/inbox'));
   expect(allowed.headers.get('location')).toBeNull();
   expect(state.rpc).toHaveBeenCalledWith('vincula_sso_gate', { p_gate_hash: expect.stringMatching(/^[a-f0-9]{64}$/), p_user_id: 'current-user' });
   state.data = null;
   const denied = await middleware(request('/inbox?c=3d9eb51d-3f32-4d62-a776-34b5283367b4'));
   const next = new URL(denied.headers.get('location')!);
   expect(next.pathname).toBe('/vincula/entry'); expect(next.searchParams.get('channel')).toBe(channel);
   state.user = null;
   expect((await middleware(request('/api/whatsapp/send'))).status).toBe(401);
 });
 it('fails closed for expired gate, database error, missing cookie and old standalone host', async () => {
   state.data = { account_id: 'mapped-account', expires_at: new Date(Date.now()-1).toISOString() };
   expect((await middleware(request('/api/inbox/conversations/open'))).status).toBe(401);
   state.error = { message: 'backend unavailable' };
   expect((await middleware(request('/api/whatsapp/config'))).status).toBe(401);
   expect((await middleware(request('/inbox', false))).headers.get('location')).toContain('/vincula/entry');
   expect((await middleware(request('/inbox', true, 'crm-whatssap-crm-whatssap-app.kidszc.easypanel.host'))).headers.get('location')).toBe('https://vincula.vip/');
 });
 it.each(['/login','/signup','/forgot-password'])('does not expose a separate password form at %s', async path => {
   state.data = null;
   expect((await middleware(request(path))).headers.get('location')).toBe('https://vincula.vip/');
 });
 it.each(['/api/whatsapp/webhook','/api/v1/messages','/api/flows/cron','/api/automations/cron','/api/integrations/vincula/sso/launch','/vincula/entry','/_next/static/app.js'])('leaves independently authenticated machine/entry/static route %s untouched', async path => {
   state.user = null; const response = await middleware(request(path, false));
   expect(response.headers.get('location')).toBeNull(); expect(state.authCalls).toBe(0); expect(state.rpc).not.toHaveBeenCalled();
 });
 it('rejects unsafe context-cookie origins', () => {
   expect(readBrowserContext(encodeURIComponent(JSON.stringify({ ...context, parentOrigin: 'https://evil.test' })))).toBeNull();
 });
});
