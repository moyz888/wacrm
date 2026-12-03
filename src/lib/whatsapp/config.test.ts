import { describe, expect, it, vi, afterEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getWhatsAppConfig, getConversationWhatsAppConfig } from './config';

const lines = [
  {
    id: 'first',
    account_id: 'ours',
    phone_number_id: '111',
    access_token: 'encrypted',
    created_at: '2026-11-29',
  },
  {
    id: 'second',
    account_id: 'ours',
    phone_number_id: '222',
    access_token: 'encrypted',
    created_at: '2026-12-03',
  },
  {
    id: 'foreign',
    account_id: 'theirs',
    phone_number_id: '333',
    access_token: 'encrypted',
    created_at: '2026-01-01',
  },
];
const threads = [
  { id: 'thread-first', account_id: 'ours', whatsapp_config_id: 'first' },
  { id: 'thread-second', account_id: 'ours', whatsapp_config_id: 'second' },
  { id: 'thread-foreign', account_id: 'theirs', whatsapp_config_id: 'foreign' },
  { id: 'thread-orphan', account_id: 'ours', whatsapp_config_id: 'missing' },
];

function database(fail = false): SupabaseClient {
  return {
    from(table: string) {
      const filters: [string, unknown][] = [];
      let orderColumn = '';
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => {
          filters.push([key, value]);
          return query;
        },
        order: (key: string) => {
          if (!orderColumn) orderColumn = key;
          return query;
        },
        limit: () => query,
        maybeSingle: async () => {
          if (fail)
            return { data: null, error: { message: 'database unavailable' } };
          const rows = (table === 'whatsapp_config'
            ? lines
            : threads) as unknown as Record<string, unknown>[];
          const matches = rows.filter((row) =>
            filters.every(([key, value]) => row[key] === value)
          );
          if (orderColumn)
            matches.sort((a, b) =>
              String(a[orderColumn]).localeCompare(String(b[orderColumn]))
            );
          return { data: matches[0] ?? null, error: null };
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
}

describe('WhatsApp line routing', () => {
  it('keeps the oldest line as the default', async () => {
    expect((await getWhatsAppConfig(database(), 'ours'))?.id).toBe('first');
  });
  it('selects the requested second line', async () => {
    expect(
      (await getWhatsAppConfig(database(), 'ours', 'second'))?.phone_number_id
    ).toBe('222');
  });
  it('never substitutes the default for an unknown or foreign line', async () => {
    expect(await getWhatsAppConfig(database(), 'ours', 'foreign')).toBeNull();
    expect(await getWhatsAppConfig(database(), 'ours', 'missing')).toBeNull();
  });
  it('routes the two threads independently even when one account owns both', async () => {
    expect(
      (await getConversationWhatsAppConfig(database(), 'ours', 'thread-first'))
        ?.id
    ).toBe('first');
    expect(
      (await getConversationWhatsAppConfig(database(), 'ours', 'thread-second'))
        ?.id
    ).toBe('second');
  });
  it('does not fall back to the first line when the bound line is missing', async () => {
    expect(
      await getConversationWhatsAppConfig(database(), 'ours', 'thread-orphan')
    ).toBeNull();
  });
  it('rejects missing and cross-account conversations', async () => {
    await expect(
      getConversationWhatsAppConfig(database(), 'ours', 'thread-foreign')
    ).rejects.toThrow();
    await expect(
      getConversationWhatsAppConfig(database(), 'ours', 'missing')
    ).rejects.toThrow();
  });
  it('fails closed on database errors', async () => {
    await expect(getWhatsAppConfig(database(true), 'ours')).rejects.toThrow();
    await expect(
      getConversationWhatsAppConfig(database(true), 'ours', 'thread-second')
    ).rejects.toThrow();
  });
});

// The AI and automation senders share this function: verify the real Meta
// request uses the conversation's phone_number_id, not the account default.
const sendState = vi.hoisted(() => ({ db: null as unknown as SupabaseClient }));
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => sendState.db }));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'test-token' }));
import { engineSendText } from '@/lib/flows/meta-send';

describe('AI/flow sender with two lines', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('sends the AI reply through the receiving line', async () => {
    const lookup = database();
    sendState.db = {
      from(table: string) {
        if (table === 'whatsapp_config') return lookup.from(table);
        const base = lookup.from(table);
        const chain = {
          select: (columns: string) =>
            columns === 'whatsapp_config_id' ? base.select(columns) : chain,
          eq: () => chain,
          maybeSingle: async () => ({
            data: { phone: '+15551234567' },
            error: null,
          }),
          insert: () => chain,
          update: () => chain,
          then: (resolve: (value: unknown) => unknown) =>
            resolve({ error: null }),
        };
        return chain;
      },
    } as unknown as SupabaseClient;
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({ messages: [{ id: 'meta-reply' }] })
    );
    vi.stubGlobal('fetch', fetchMock);
    await engineSendText({
      accountId: 'ours',
      userId: 'agent',
      conversationId: 'thread-second',
      contactId: 'customer',
      text: 'Respuesta de prueba',
      aiGenerated: true,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/222\/messages$/);
  });
});
