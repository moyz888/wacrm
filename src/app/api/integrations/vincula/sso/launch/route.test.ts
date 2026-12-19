import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ admin: vi.fn(), launch: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: h.admin }));
vi.mock('@/lib/integrations/vincula-sso', async original => ({ ...await original<typeof import('@/lib/integrations/vincula-sso')>(), launchSso: h.launch, rpc: h.rpc }));
import { MASTER_SUBJECT, MASTER_WORKSPACE } from '@/lib/integrations/vincula-sso';
import { POST as launch } from './route';
import { POST as revoke } from '../revoke/route';
const secret = 'test-dedicated-sso-secret-at-least-32-characters';
function request(body: object, purpose: string) {
  const raw = JSON.stringify(body), timestamp = String(Date.now());
  const signature = 'sha256=' + createHmac('sha256', secret).update(purpose + timestamp + '\n' + raw).digest('hex');
  return new Request('https://crm.vincula.vip/api/integrations/vincula/sso/launch', { method: 'POST', body: raw,
    headers: { 'x-vincula-timestamp': timestamp, 'x-vincula-signature': signature } });
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv('VINCULA_SSO_SECRET', secret); h.launch.mockResolvedValue({ ticket: 't'.repeat(43), expiresAt: Date.now() + 60000, consumeUrl: 'https://crm.vincula.vip/api/integrations/vincula/sso/consume' }); });
afterEach(() => vi.unstubAllEnvs());
const actorKey = 'a'.repeat(64), requestId = 'cc3fbc5d-7cc5-4a18-b514-de35fd3d9462';
describe('signed SSO launch and revoke HTTP contracts', () => {
  const body = () => { const issuedAt = Date.now(); return { issuer: 'https://vincula.vip', audience: 'vincula-crm', workspaceKey: MASTER_WORKSPACE, ownerSubject: MASTER_SUBJECT,
    subjectKey: MASTER_SUBJECT, actorKey, role: 'owner', workspaceName: 'Vincula', displayName: 'Master', parentOrigin: 'https://vincula.vip',
    returnPath: '/inbox', requestId, issuedAt, expiresAt: issuedAt + 60000, challenge: 'b'.repeat(64) }; };
  it('authenticates and validates launch before accessing the privileged backend', async () => {
    expect((await launch(request(body(), 'vincula.crm.links.v1\n'))).status).toBe(401);
    expect((await launch(request({ ...body(), accountId: 'arbitrary' }, 'vincula.crm.sso.v1\n'))).status).toBe(400);
    expect(h.admin).not.toHaveBeenCalled(); expect(h.launch).not.toHaveBeenCalled();
    const response = await launch(request(body(), 'vincula.crm.sso.v1\n'));
    expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
    expect(h.launch).toHaveBeenCalledTimes(1);
  });
  it('separates revoke signatures and forwards the original logout timestamp for replay-safe ordering', async () => {
    const issuedAt = Date.now()-1000, value = { actorKey, requestId, issuedAt, expiresAt: issuedAt+60000 };
    expect((await revoke(request(value, 'vincula.crm.sso.v1\n'))).status).toBe(401);
    expect(h.rpc).not.toHaveBeenCalled();
    expect((await revoke(request(value, 'vincula.crm.sso.revoke.v1\n'))).status).toBe(200);
    expect(h.rpc).toHaveBeenCalledWith(undefined, 'vincula_sso_revoke', { p_actor_key: actorKey, p_request_id: requestId, p_issued_at: new Date(issuedAt).toISOString() });
  });
});
