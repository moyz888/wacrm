import { describe, expect, it } from 'vitest';
import type { AccountContext } from '@/lib/auth/account';
import { openContactConversation } from './open-conversation';

type Row = Record<string, unknown>;
function context(options: { role?: AccountContext['role']; tables?: Record<string, Row[]>; race?: boolean } = {}) {
  const tables: Record<string, Row[]> = { contacts: [{ id: 'contact', account_id: 'account' }], whatsapp_config: [{ id: 'line', account_id: 'account' }],
    conversations: [] as Row[], ...options.tables };
  const inserts: Row[] = [], queries: { table: string; filters: [string, unknown][]; select?: string }[] = [];
  let race = options.race;
  const db = { from(table: string) {
    const query = { table, filters: [] as [string, unknown][], select: '' };
    queries.push(query);
    let inserting: Row | null = null;
    let rows = [...(tables[table] || [])];
    const result = () => ({ data: rows, error: null });
    const chain = {
      select(columns: string) { query.select = columns; return chain; },
      eq(key: string, value: unknown) { query.filters.push([key, value]); rows = rows.filter(row => row[key] === value); return chain; },
      order() { return chain; }, limit(count: number) { rows = rows.slice(0, count); return chain; },
      maybeSingle() { return Promise.resolve({ data: rows[0] || null, error: null }); },
      insert(row: Row) { inserting = row; inserts.push(row); return chain; },
      single() {
        if (race) {
          race = false;
          tables.conversations.push({ id: 'raced', ...inserting });
          return Promise.resolve({ data: null, error: { code: '23505' } });
        }
        return Promise.resolve({ data: { id: 'created', ...inserting }, error: null });
      },
      then(resolve: (value: ReturnType<typeof result>) => unknown) { return Promise.resolve(result()).then(resolve); },
    };
    return chain;
  } };
  const ctx = { supabase: db, userId: 'user', accountId: 'account', role: options.role || 'agent', account: { id: 'account', name: 'Test' } } as unknown as AccountContext;
  return { ctx, inserts, queries };
}

describe('explicit contact and line navigation', () => {
  it('opens the existing conversation only on the selected account and line', async () => {
    const test = context({ role: 'viewer', tables: { conversations: [
      { id: 'wrong-line', account_id: 'account', contact_id: 'contact', whatsapp_config_id: 'other-line' },
      { id: 'wrong-account', account_id: 'other-account', contact_id: 'contact', whatsapp_config_id: 'line' },
      { id: 'right', account_id: 'account', contact_id: 'contact', whatsapp_config_id: 'line' },
    ] } });
    expect(await openContactConversation(test.ctx, 'contact', 'line')).toBe('right');
    expect(test.inserts).toEqual([]);
    expect(test.queries.every(query => query.filters.some(([key, value]) => key === 'account_id' && value === 'account'))).toBe(true);
    expect(test.queries.find(query => query.table === 'whatsapp_config')?.select).toBe('id');
  });

  it('verifies ownership of both contact and line before creating a conversation', async () => {
    const invalidTables: Record<string, Row[]>[] = [{ contacts: [{ id: 'contact', account_id: 'other' }] },
      { whatsapp_config: [{ id: 'line', account_id: 'other' }] }];
    for (const tables of invalidTables) {
      const test = context({ tables });
      await expect(openContactConversation(test.ctx, 'contact', 'line')).rejects.toMatchObject({ status: 404 });
      expect(test.inserts).toEqual([]);
    }
  });

  it('creates only a thread, attributed to the authenticated agent', async () => {
    const test = context();
    expect(await openContactConversation(test.ctx, 'contact', 'line')).toBe('created');
    expect(test.inserts).toEqual([{ account_id: 'account', user_id: 'user', contact_id: 'contact', whatsapp_config_id: 'line' }]);
  });

  it('prevents viewers from creating and handles a concurrent create without duplicates', async () => {
    const viewer = context({ role: 'viewer' });
    await expect(openContactConversation(viewer.ctx, 'contact', 'line')).rejects.toMatchObject({ status: 403 });
    expect(viewer.inserts).toEqual([]);
    const raced = context({ race: true });
    expect(await openContactConversation(raced.ctx, 'contact', 'line')).toBe('raced');
    expect(raced.inserts).toHaveLength(1);
  });
});
