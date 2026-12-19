import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  authenticateVinculaLinks, parseVinculaLinkRequest, readVinculaLinkBody,
  resolveVinculaLinks, VINCULA_CRM_ACCOUNT_ID, VINCULA_LINK_MAX_BODY,
  VINCULA_LINK_SIGNATURE_CONTEXT,
} from './vincula-links';

const now = 1_798_000_000_000;
const timestamp = String(now);
const secret = 'test-meta-secret';
const input = { workspaceKey: 'a'.repeat(64), phoneNumberId: '1378842461984528', businessAccountId: '966745786487665', phones: ['593999819542'] };
const body = JSON.stringify(input);
function signature(text = body, time = timestamp, key = secret, context = VINCULA_LINK_SIGNATURE_CONTEXT) {
  return 'sha256=' + createHmac('sha256', key).update(context + time + '\n' + text).digest('hex');
}

describe('Vincula server authentication', () => {
  it('accepts only the context-specific signature of the exact bytes and timestamp', () => {
    expect(() => authenticateVinculaLinks(body, timestamp, signature(), secret, now)).not.toThrow();
    for (const candidate of [signature(body, timestamp, 'wrong'), signature(body, timestamp, secret, ''), 'sha256=00', null]) {
      expect(() => authenticateVinculaLinks(body, timestamp, candidate, secret, now)).toThrow('Invalid authentication');
    }
    expect(() => authenticateVinculaLinks(body + ' ', timestamp, signature(), secret, now)).toThrow();
  });

  it('rejects stale, future, malformed and changed timestamps', () => {
    for (const time of [String(now - 120_001), String(now + 120_001), '1e12', ' 1798000000000', null]) {
      expect(() => authenticateVinculaLinks(body, time, signature(body, time || ''), secret, now)).toThrow();
    }
    expect(() => authenticateVinculaLinks(body, String(now - 1), signature(), secret, now)).toThrow();
    const boundary = String(now - 120_000);
    expect(() => authenticateVinculaLinks(body, boundary, signature(body, boundary), secret, now)).not.toThrow();
  });

  it('fails closed when the shared secret is missing', () => {
    expect(() => authenticateVinculaLinks(body, timestamp, signature(), undefined, now)).toThrow('Integration unavailable');
  });
});

describe('bounded validated lookup requests', () => {
  it('limits the actual stream even without Content-Length', async () => {
    await expect(readVinculaLinkBody(new Request('https://crm.test/resolve', {
      method: 'POST', body: 'x'.repeat(VINCULA_LINK_MAX_BODY + 1),
    }))).rejects.toMatchObject({ status: 413 });
    expect(await readVinculaLinkBody(new Request('https://crm.test/resolve', { method: 'POST', body }))).toBe(body);
  });

  it('accepts deduplicated canonical numbers and rejects account input, partial and formatted phones', () => {
    expect(parseVinculaLinkRequest(JSON.stringify({ ...input, phones: [...input.phones, ...input.phones] })).phones).toEqual(input.phones);
    const invalid = [null, [], {}, { ...input, accountId: VINCULA_CRM_ACCOUNT_ID },
      { ...input, phones: Array(51).fill('593999819542') },
      ...['+593999819542', '0999819542', '819542', '593%'].map(phone => ({ ...input, phones: [phone] })),
      { ...input, phoneNumberId: 'x' }, { ...input, businessAccountId: '' }];
    for (const value of invalid) expect(() => parseVinculaLinkRequest(JSON.stringify(value))).toThrow('Invalid request');
  });
});

type Row = Record<string, unknown>;
function database(tables: Record<string, Row[]>, failTable?: string, tenantAccount = VINCULA_CRM_ACCOUNT_ID) {
  const queries: { table: string; columns?: string; eq: [string, unknown][]; in: [string, unknown[]][] }[] = [];
  const db = { rpc: async () => ({ data: tenantAccount, error: null }), from(table: string) {
    const query = { table, columns: '', eq: [] as [string, unknown][], in: [] as [string, unknown[]][] };
    queries.push(query);
    let rows = [...(tables[table] || [])];
    const chain = {
      select(columns: string) { query.columns = columns; return chain; },
      eq(key: string, value: unknown) { query.eq.push([key, value]); rows = rows.filter(row => row[key] === value); return chain; },
      in(key: string, values: unknown[]) { query.in.push([key, values]); rows = rows.filter(row => values.includes(row[key])); return chain; },
      order(key: string) { rows.sort((a, b) => String(a[key]).localeCompare(String(b[key]))); return chain; },
      limit(count: number) { rows = rows.slice(0, count); return chain; },
      then(resolve: (value: { data: Row[]; error: unknown }) => unknown) {
        return Promise.resolve({ data: rows, error: failTable === table ? { message: 'private error' } : null }).then(resolve);
      },
    };
    return chain;
  } } as unknown as SupabaseClient;
  return { db, queries };
}
const account = VINCULA_CRM_ACCOUNT_ID;
const config = { id: 'line-1', account_id: account, phone_number_id: input.phoneNumberId, waba_id: input.businessAccountId };
const contact = { id: 'contact-1', account_id: account, phone_normalized: input.phones[0] };

describe('account- and line-scoped read-only matching', () => {
  it('returns only an exact requested contact on the correct business line, with unread count', async () => {
    const { db, queries } = database({
      whatsapp_config: [config, { ...config, id: 'other-account-line', account_id: 'other' }],
      contacts: [contact, { ...contact, id: 'other-tenant', account_id: 'other' },
        { ...contact, id: 'suffix-only', phone_normalized: '349999819542' }],
      conversations: [
        { id: 'correct', contact_id: contact.id, account_id: account, whatsapp_config_id: config.id, unread_count: 3, created_at: '2026-01-01' },
        { id: 'wrong-line', contact_id: contact.id, account_id: account, whatsapp_config_id: 'line-2', unread_count: 9 },
        { id: 'wrong-account', contact_id: contact.id, account_id: 'other', whatsapp_config_id: config.id, unread_count: 9 },
      ],
    });
    const result = await resolveVinculaLinks(db, input);
    expect(result).toEqual({ phoneNumberId: input.phoneNumberId, businessAccountId: input.businessAccountId,
      links: [{ phone: input.phones[0], contactId: 'contact-1', conversationId: 'correct', whatsappConfigId: 'line-1', unreadCount: 3 }] });
    expect(queries.every(query => query.eq.some(([key, value]) => key === 'account_id' && value === account))).toBe(true);
    expect(queries.find(query => query.table === 'contacts')?.columns).toBe('id, phone_normalized');
    expect(queries.find(query => query.table === 'conversations')?.columns).not.toContain('message');
  });

  it('fails closed for wrong account, WABA, phone line or duplicate configuration', async () => {
    for (const configs of [[{ ...config, account_id: 'other' }], [{ ...config, waba_id: '00000' }],
      [{ ...config, phone_number_id: '00000' }], [config, { ...config, id: 'duplicate' }]]) {
      await expect(resolveVinculaLinks(database({ whatsapp_config: configs }).db, input)).rejects.toMatchObject({ status: 403 });
    }
  });

  it('does not create a contact or conversation, and reports no unread when no conversation exists', async () => {
    expect((await resolveVinculaLinks(database({ whatsapp_config: [config], contacts: [contact] }).db, input)).links)
      .toEqual([{ phone: input.phones[0], contactId: contact.id, conversationId: null, whatsappConfigId: config.id, unreadCount: 0 }]);
    expect((await resolveVinculaLinks(database({ whatsapp_config: [config] }).db, input)).links).toEqual([]);
  });

  it('refuses ambiguous legacy contact duplicates and propagates database failure without data', async () => {
    expect((await resolveVinculaLinks(database({ whatsapp_config: [config], contacts: [contact, { ...contact, id: 'duplicate' }] }).db, input)).links).toEqual([]);
    await expect(resolveVinculaLinks(database({ whatsapp_config: [config] }, 'contacts').db, input))
      .rejects.toMatchObject({ status: 503, message: 'Integration unavailable' });
  });
  it('never falls back to the master account for an unknown tenant mapping', async () => {
    const { db } = database({ whatsapp_config: [config], contacts: [contact] });
    db.rpc = (async () => ({ data: null, error: null })) as unknown as typeof db.rpc;
    await expect(resolveVinculaLinks(db, input)).rejects.toMatchObject({ status: 403 });
  });
  it('uses a different mapped tenant account and cannot read the master line through that mapping', async () => {
    const tenantAccount = '11111111-1111-4111-8111-111111111111';
    await expect(resolveVinculaLinks(database({ whatsapp_config: [config], contacts: [contact] }, undefined, tenantAccount).db, input))
      .rejects.toMatchObject({ status: 403 });
    const owned = { ...input, workspaceKey: 'f'.repeat(64), phoneNumberId: '999999999999' };
    const test = database({ whatsapp_config: [{ ...config, account_id: tenantAccount, phone_number_id: owned.phoneNumberId }],
      contacts: [{ ...contact, id: 'tenant-contact', account_id: tenantAccount }, contact] }, undefined, tenantAccount);
    const result = await resolveVinculaLinks(test.db, owned);
    expect(result.links.map(link => link.contactId)).toEqual(['tenant-contact']);
    expect(test.queries.every(query => query.eq.some(([key, value]) => key === 'account_id' && value === tenantAccount))).toBe(true);
  });
});
