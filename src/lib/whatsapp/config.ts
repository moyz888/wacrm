import type { SupabaseClient } from '@supabase/supabase-js';
import type { WhatsAppConfig } from '@/types';

/** The oldest line remains the default for account-wide campaigns and new chats. */
export async function getWhatsAppConfig(
  db: SupabaseClient,
  accountId: string,
  configId?: string | null,
): Promise<WhatsAppConfig | null> {
  let query = db.from('whatsapp_config').select('*').eq('account_id', accountId);
  if (configId) query = query.eq('id', configId);
  const { data, error } = await query
    .order('created_at', { ascending: true }).order('id', { ascending: true })
    .limit(1).maybeSingle();
  if (error) throw new Error('Could not load WhatsApp line');
  return data as WhatsAppConfig | null;
}

/** All human, AI, flow and automation replies use the receiving line. */
export async function getConversationWhatsAppConfig(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
): Promise<WhatsAppConfig | null> {
  const { data, error } = await db.from('conversations')
    .select('whatsapp_config_id').eq('account_id', accountId)
    .eq('id', conversationId).maybeSingle();
  if (error || !data) throw new Error('Could not load conversation WhatsApp line');
  return getWhatsAppConfig(db, accountId, data.whatsapp_config_id);
}
