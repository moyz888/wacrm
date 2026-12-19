import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ context: vi.fn(), open: vi.fn() }));
vi.mock('@/lib/auth/account', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/auth/account')>(), getCurrentAccount: state.context,
}));
vi.mock('@/lib/inbox/open-conversation', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/inbox/open-conversation')>(), openContactConversation: state.open,
}));
import { UnauthorizedError } from '@/lib/auth/account';
import { POST } from './route';

const contactId = 'cc3fbc5d-7cc5-4a18-b514-de35fd3d9462';
const whatsappConfigId = '52c5b82f-c94f-4d1e-a605-c3c8d908a96c';
function request(body: unknown = { contactId, whatsappConfigId }, origin = 'https://crm.test') {
  return new Request('https://crm.test/api/inbox/conversations/open', {
    method: 'POST', headers: { Origin: origin }, body: JSON.stringify(body),
  });
}
describe('authenticated explicit thread opening', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.context.mockResolvedValue({ userId: 'user', accountId: 'account' });
    state.open.mockResolvedValue('3d9eb51d-3f32-4d62-a776-34b5283367b4');
  });
  it('rejects cross-site calls and unauthenticated users before opening anything', async () => {
    expect((await POST(request(undefined, 'https://other.test'))).status).toBe(403);
    expect(state.context).not.toHaveBeenCalled();
    state.context.mockRejectedValue(new UnauthorizedError());
    expect((await POST(request())).status).toBe(401);
    expect(state.open).not.toHaveBeenCalled();
  });
  it('rejects malformed identifiers and unexpected fields', async () => {
    for (const body of [{ contactId: 'invalid', whatsappConfigId }, { contactId },
      { contactId, whatsappConfigId, accountId: 'other' }]) {
      expect((await POST(request(body))).status).toBe(400);
    }
    expect(state.open).not.toHaveBeenCalled();
  });
  it('opens only the validated selected contact and line with the current context', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(state.open).toHaveBeenCalledWith(await state.context.mock.results[0].value, contactId, whatsappConfigId);
    expect(await response.json()).toEqual({ conversationId: '3d9eb51d-3f32-4d62-a776-34b5283367b4' });
  });
  it('supports TLS termination without trusting an attacker-controlled forwarded host', async () => {
    const legitimate = new Request('http://localhost:3000/api/inbox/conversations/open', {
      method: 'POST', body: JSON.stringify({ contactId, whatsappConfigId }),
      headers: { host: 'crm.vincula.vip', origin: 'https://crm.vincula.vip' },
    });
    expect((await POST(legitimate)).status).toBe(200);
    const forged = new Request('https://crm.test/api/inbox/conversations/open', {
      method: 'POST', body: JSON.stringify({ contactId, whatsappConfigId }),
      headers: { host: 'crm.test', origin: 'https://other.test', 'x-forwarded-host': 'other.test' },
    });
    expect((await POST(forged)).status).toBe(403);
  });
});
