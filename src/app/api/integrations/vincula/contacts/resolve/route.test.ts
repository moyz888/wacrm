import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ admin: vi.fn(), resolve: vi.fn() }));
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: state.admin }));
vi.mock('@/lib/integrations/vincula-links', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/integrations/vincula-links')>(),
  resolveVinculaLinks: state.resolve,
}));
import { POST } from './route';

describe('Vincula lookup HTTP boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VINCULA_SSO_SECRET', 'test-sso-secret-with-at-least-32-characters');
    state.resolve.mockResolvedValue({ phoneNumberId: '1378842461984528', businessAccountId: '966745786487665', links: [] });
  });
  afterEach(() => vi.unstubAllEnvs());
  const body = JSON.stringify({ workspaceKey: 'a'.repeat(64), phoneNumberId: '1378842461984528', businessAccountId: '966745786487665', phones: ['593999819542'] });
  function request(rawBody = body, validSignature = true) {
    const timestamp = String(Date.now());
    const signature = 'sha256=' + createHmac('sha256', process.env.VINCULA_SSO_SECRET!)
      .update('vincula.crm.links.v1\n' + timestamp + '\n' + rawBody).digest('hex');
    return new Request('https://crm.test/api/integrations/vincula/contacts/resolve', { method: 'POST', body: rawBody,
      headers: { 'x-vincula-timestamp': timestamp, 'x-vincula-signature': validSignature ? signature : 'sha256=' + '0'.repeat(64) } });
  }
  it('authenticates and validates before creating a privileged client', async () => {
    expect((await POST(request(body, false))).status).toBe(401);
    expect((await POST(request('{'))).status).toBe(400);
    expect(state.admin).not.toHaveBeenCalled();
    expect(state.resolve).not.toHaveBeenCalled();
  });
  it('returns only the bounded link response with private caching disabled', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual(await state.resolve.mock.results[0].value);
    expect(state.resolve).toHaveBeenCalledTimes(1);
  });
});
