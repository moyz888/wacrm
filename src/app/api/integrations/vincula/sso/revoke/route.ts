import { supabaseAdmin } from '@/lib/flows/admin-client';
import { readVinculaLinkBody, VinculaLinkError } from '@/lib/integrations/vincula-links';
import { authenticateSso, parseRevoke, rpc, SsoError } from '@/lib/integrations/vincula-sso';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store' };
export async function POST(request: Request) {
  try {
    const raw = await readVinculaLinkBody(request);
    authenticateSso(raw, request.headers.get('x-vincula-timestamp'), request.headers.get('x-vincula-signature'), 'vincula.crm.sso.revoke.v1\n');
    const input = parseRevoke(raw);
    await rpc(supabaseAdmin(), 'vincula_sso_revoke', { p_actor_key: input.actorKey, p_request_id: input.requestId, p_issued_at: new Date(input.issuedAt).toISOString() });
    return Response.json({ ok: true }, { headers });
  } catch (error) {
    return Response.json({ error: 'Vincula session unavailable' }, { status: error instanceof SsoError || error instanceof VinculaLinkError ? error.status : 503, headers });
  }
}
