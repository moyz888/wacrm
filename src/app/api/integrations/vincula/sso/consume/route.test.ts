import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';
const h = vi.hoisted(() => ({ consume: vi.fn(), admin: vi.fn(), session: vi.fn() }));
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: h.admin }));
vi.mock('@/lib/supabase/server', () => ({ createClient: h.session }));
vi.mock('@/lib/integrations/vincula-sso', async original => ({ ...await original<typeof import('@/lib/integrations/vincula-sso')>(), consumeSso: h.consume }));
import { SsoError, SSO_NONCE_PREFIX, SSO_GATE_COOKIE } from '@/lib/integrations/vincula-sso';
import { readBrowserContext } from '@/lib/integrations/vincula-sso-browser';
import { POST } from './route';
const channel = 'cc3fbc5d-7cc5-4a18-b514-de35fd3d9462', challenge = 'c'.repeat(64), ticket = 't'.repeat(43);
const context = { parentOrigin: 'https://vincula.vip', channel };
function request(origin = context.parentOrigin, cookie = SSO_NONCE_PREFIX + channel + '=' + challenge) {
  return new Request('https://crm.vincula.vip/api/integrations/vincula/sso/consume', { method: 'POST',
    headers: { origin, cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ticket, challenge }) });
}
beforeEach(() => {
  vi.clearAllMocks();
  h.consume.mockResolvedValue({ gate: 'g'.repeat(43), expiresAt: new Date(Date.now() + 43_200_000).toISOString(), returnPath: '/inbox' });
});
describe('SSO browser consume boundary', () => {
  it('blocks wrong origins and missing nonce before privileged/session work', async () => {
    expect((await POST(request('https://evil.test'))).status).toBe(403);
    expect((await POST(request(undefined, ''))).status).toBe(403);
    expect(h.admin).not.toHaveBeenCalled(); expect(h.session).not.toHaveBeenCalled(); expect(h.consume).not.toHaveBeenCalled();
  });
  it('sets an opaque 12-hour host-only secure gate and redirects without exposing the ticket or auth tokens', async () => {
    const response = await POST(request()) as NextResponse;
    expect(response.status).toBe(303); expect(response.headers.get('location')).toBe('https://crm.vincula.vip/inbox');
    expect(response.cookies.get(SSO_GATE_COOKIE)).toMatchObject({ value: 'g'.repeat(43), httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 43_200 });
    expect(response.cookies.get(SSO_GATE_COOKIE)).not.toHaveProperty('domain');
    expect(response.cookies.get(SSO_NONCE_PREFIX + channel)?.maxAge).toBe(0);
    expect(readBrowserContext(response.cookies.get('__Host-vincula-crm-context')?.value)).toEqual(context);
    expect(response.headers.get('location')).not.toContain(ticket);
  });
  it('returns an exact-channel parent error when consume fails, without a password fallback', async () => {
    h.consume.mockRejectedValue(new SsoError(403));
    const response = await POST(request()); const html = await response.text();
    expect(response.status).toBe(403); expect(html).toContain('vincula-crm-error'); expect(html).toContain(channel);
    expect(html).toContain('"message":"No se pudo abrir el CRM.'); expect(html).not.toContain('"code":');
    expect(html).not.toContain(ticket); expect(html).not.toContain('<input'); expect(html).not.toContain('/login');
  });
});
