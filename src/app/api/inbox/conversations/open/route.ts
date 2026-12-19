import { getCurrentAccount, UnauthorizedError, ForbiddenError } from '@/lib/auth/account';
import { parseInboxDeepLink } from '@/lib/inbox/deep-link';
import { openContactConversation, OpenConversationError } from '@/lib/inbox/open-conversation';
import { readVinculaLinkBody, VinculaLinkError } from '@/lib/integrations/vincula-links';

const headers = { 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });

export async function POST(request: Request) {
  try {
    // A cross-site form or fetch cannot create threads under the user's cookies.
    // Compare the actual Host too: TLS can terminate at Easypanel while the
    // internal Next request URL uses http/localhost. Do not trust forwarded hosts.
    const origin = request.headers.get('origin');
    let sameOrigin = false;
    if (origin) {
      try {
        const url = new URL(origin);
        const host = request.headers.get('host') || new URL(request.url).host;
        sameOrigin = url.origin === origin && ['https:', 'http:'].includes(url.protocol)
          && url.host.toLowerCase() === host.toLowerCase();
      } catch { /* Invalid or opaque origins remain rejected. */ }
    }
    if (!sameOrigin) {
      return json({ error: 'Invalid origin' }, 403);
    }
    const ctx = await getCurrentAccount();
    const text = await readVinculaLinkBody(request);
    if (text.length > 512) return json({ error: 'Invalid request' }, 400);
    let body: unknown;
    try { body = JSON.parse(text); } catch { return json({ error: 'Invalid request' }, 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid request' }, 400);
    }
    const input = body as Record<string, unknown>;
    if (Object.keys(input).some(key => !['contactId', 'whatsappConfigId'].includes(key)) ||
      typeof input.contactId !== 'string' || typeof input.whatsappConfigId !== 'string') {
      return json({ error: 'Invalid request' }, 400);
    }
    const target = parseInboxDeepLink(new URLSearchParams({ contact: input.contactId, line: input.whatsappConfigId }));
    if (target?.kind !== 'contact') return json({ error: 'Invalid request' }, 400);
    const conversationId = await openContactConversation(ctx, target.contactId, target.lineId);
    return json({ conversationId });
  } catch (error) {
    if (error instanceof OpenConversationError || error instanceof UnauthorizedError || error instanceof ForbiddenError || error instanceof VinculaLinkError) {
      return json({ error: error.message }, error.status);
    }
    return json({ error: 'Conversation unavailable' }, 503);
  }
}
