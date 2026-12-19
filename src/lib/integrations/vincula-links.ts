import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

// Historical master account identifier, retained for seed/fixture references.
// The bridge now resolves each account only through the private tenant mapping.
export const VINCULA_CRM_ACCOUNT_ID = '9bcc9e00-3dba-44d3-ac18-b5a4a280a6f1';
export const VINCULA_LINK_SIGNATURE_CONTEXT = 'vincula.crm.links.v1\n';
export const VINCULA_LINK_MAX_BODY = 16_384;
const MAX_AGE_MS = 120_000;

export class VinculaLinkError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface VinculaLinkRequest {
  workspaceKey: string;
  phoneNumberId: string;
  businessAccountId: string;
  phones: string[];
}

export interface VinculaContactLink {
  phone: string;
  contactId: string;
  conversationId: string | null;
  whatsappConfigId: string;
  unreadCount: number;
}

/** Read the actual stream, not just the untrusted Content-Length header. */
export async function readVinculaLinkBody(request: Request): Promise<string> {
  if (Number(request.headers.get('content-length') || 0) > VINCULA_LINK_MAX_BODY) {
    throw new VinculaLinkError(413, 'Request too large');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new VinculaLinkError(400, 'Invalid request');
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > VINCULA_LINK_MAX_BODY) {
        await reader.cancel();
        throw new VinculaLinkError(413, 'Request too large');
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof VinculaLinkError) throw error;
    throw new VinculaLinkError(400, 'Invalid request');
  } finally {
    reader.releaseLock();
  }
}

export function authenticateVinculaLinks(
  rawBody: string,
  timestamp: string | null,
  signature: string | null,
  secret: string | undefined,
  now = Date.now(),
): void {
  if (!secret) throw new VinculaLinkError(503, 'Integration unavailable');
  if (
    !timestamp || !/^\d{13}$/.test(timestamp) ||
    !Number.isSafeInteger(Number(timestamp)) ||
    Math.abs(now - Number(timestamp)) > MAX_AGE_MS ||
    !signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)
  ) throw new VinculaLinkError(401, 'Invalid authentication');

  const expected = createHmac('sha256', secret)
    .update(VINCULA_LINK_SIGNATURE_CONTEXT + timestamp + '\n' + rawBody)
    .digest();
  const presented = Buffer.from(signature.slice(7), 'hex');
  if (!timingSafeEqual(expected, presented)) {
    throw new VinculaLinkError(401, 'Invalid authentication');
  }
}

export function parseVinculaLinkRequest(rawBody: string): VinculaLinkRequest {
  let value: unknown;
  try { value = JSON.parse(rawBody); } catch {
    throw new VinculaLinkError(400, 'Invalid request');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new VinculaLinkError(400, 'Invalid request');
  }
  const body = value as Record<string, unknown>;
  if (
    Object.keys(body).some(key => !['workspaceKey', 'phoneNumberId', 'businessAccountId', 'phones'].includes(key)) ||
    typeof body.workspaceKey !== 'string' || !/^[a-f0-9]{64}$/.test(body.workspaceKey) ||
    typeof body.phoneNumberId !== 'string' || !/^\d{5,30}$/.test(body.phoneNumberId) ||
    typeof body.businessAccountId !== 'string' || !/^\d{5,30}$/.test(body.businessAccountId) ||
    !Array.isArray(body.phones) || body.phones.length > 50 ||
    body.phones.some(phone => typeof phone !== 'string' || !/^[1-9]\d{6,14}$/.test(phone))
  ) throw new VinculaLinkError(400, 'Invalid request');
  return {
    workspaceKey: body.workspaceKey,
    phoneNumberId: body.phoneNumberId,
    businessAccountId: body.businessAccountId,
    phones: [...new Set(body.phones as string[])],
  };
}

export async function resolveVinculaLinks(db: SupabaseClient, input: VinculaLinkRequest) {
  const { data: accountId, error: tenantError } = await db.rpc('vincula_sso_tenant_account', { p_workspace_key: input.workspaceKey });
  if (tenantError) throw new VinculaLinkError(503, 'Integration unavailable');
  if (typeof accountId !== 'string' || !/^[a-f0-9-]{36}$/.test(accountId)) throw new VinculaLinkError(403, 'Workspace unavailable');
  const { data: configs, error: configError } = await db
    .from('whatsapp_config')
    .select('id, account_id, phone_number_id, waba_id')
    .eq('account_id', accountId)
    .eq('phone_number_id', input.phoneNumberId)
    .eq('waba_id', input.businessAccountId)
    .limit(2);
  if (configError) throw new VinculaLinkError(503, 'Integration unavailable');
  const config = configs?.length === 1 ? configs[0] : null;
  // Recheck returned metadata too: no broadening if a query is accidentally changed.
  if (!config || config.account_id !== accountId ||
    config.phone_number_id !== input.phoneNumberId || config.waba_id !== input.businessAccountId) {
    throw new VinculaLinkError(403, 'Line unavailable');
  }
  const result = { phoneNumberId: input.phoneNumberId, businessAccountId: input.businessAccountId, links: [] as VinculaContactLink[] };
  if (!input.phones.length) return result;

  const { data: contacts, error: contactError } = await db
    .from('contacts')
    .select('id, phone_normalized')
    .eq('account_id', accountId)
    .in('phone_normalized', input.phones);
  if (contactError) throw new VinculaLinkError(503, 'Integration unavailable');

  const requested = new Set(input.phones);
  const byPhone = new Map<string, { id: string; phone_normalized: string }[]>();
  for (const row of contacts || []) {
    if (!requested.has(row.phone_normalized)) continue;
    const matches = byPhone.get(row.phone_normalized) || [];
    matches.push(row);
    byPhone.set(row.phone_normalized, matches);
  }
  // Legacy duplicate contacts must not silently choose a different customer.
  const uniqueContacts = [...byPhone.values()].filter(rows => rows.length === 1).map(rows => rows[0]);
  if (!uniqueContacts.length) return result;

  const { data: conversations, error: conversationError } = await db
    .from('conversations')
    .select('id, contact_id, unread_count, created_at')
    .eq('account_id', accountId)
    .eq('whatsapp_config_id', config.id)
    .in('contact_id', uniqueContacts.map(row => row.id))
    .order('created_at', { ascending: true });
  if (conversationError) throw new VinculaLinkError(503, 'Integration unavailable');
  const byContact = new Map<string, { id: string; unread_count: number }>();
  for (const row of conversations || []) {
    // Same oldest surviving conversation convention as the inbox/webhook.
    if (!byContact.has(row.contact_id)) byContact.set(row.contact_id, row);
  }
  for (const phone of input.phones) {
    const matching = byPhone.get(phone);
    if (matching?.length !== 1) continue;
    const contact = matching[0], conversation = byContact.get(contact.id);
    result.links.push({
      phone,
      contactId: contact.id,
      conversationId: conversation?.id || null,
      whatsappConfigId: config.id,
      unreadCount: conversation && Number.isSafeInteger(conversation.unread_count)
        ? Math.max(0, conversation.unread_count) : 0,
    });
  }
  return result;
}
