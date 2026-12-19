import type { AccountContext } from '@/lib/auth/account';
import { hasMinRole } from '@/lib/auth/roles';
import { isUniqueViolation } from '@/lib/contacts/dedupe';

export class OpenConversationError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** Called only after explicit, authenticated navigation; never during matching. */
export async function openContactConversation(
  ctx: AccountContext,
  contactId: string,
  whatsappConfigId: string,
): Promise<string> {
  const db = ctx.supabase;
  const [contactResult, lineResult] = await Promise.all([
    db.from('contacts').select('id').eq('account_id', ctx.accountId).eq('id', contactId).maybeSingle(),
    db.from('whatsapp_config').select('id').eq('account_id', ctx.accountId).eq('id', whatsappConfigId).maybeSingle(),
  ]);
  if (contactResult.error || lineResult.error) {
    throw new OpenConversationError(503, 'Conversation unavailable');
  }
  if (!contactResult.data || !lineResult.data) {
    throw new OpenConversationError(404, 'Conversation unavailable');
  }
  const find = () => db.from('conversations').select('id')
    .eq('account_id', ctx.accountId)
    .eq('contact_id', contactId)
    .eq('whatsapp_config_id', whatsappConfigId)
    .order('created_at', { ascending: true }).limit(1);
  const existing = await find();
  if (existing.error) throw new OpenConversationError(503, 'Conversation unavailable');
  if (existing.data?.[0]) return existing.data[0].id;
  if (!hasMinRole(ctx.role, 'agent')) {
    throw new OpenConversationError(403, 'Read-only access');
  }
  const { data, error } = await db.from('conversations').insert({
    account_id: ctx.accountId,
    user_id: ctx.userId,
    contact_id: contactId,
    whatsapp_config_id: whatsappConfigId,
  }).select('id').single();
  if (error && isUniqueViolation(error)) {
    const raced = await find();
    if (!raced.error && raced.data?.[0]) return raced.data[0].id;
  }
  if (error || !data) throw new OpenConversationError(503, 'Conversation unavailable');
  return data.id;
}
