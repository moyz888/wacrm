import { supabaseAdmin } from '@/lib/flows/admin-client';
import { readVinculaLinkBody, VinculaLinkError } from '@/lib/integrations/vincula-links';
import { authenticateSso, launchSso, parseLaunch, SsoError } from '@/lib/integrations/vincula-sso';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
export async function POST(request: Request) {
  try {
    const raw = await readVinculaLinkBody(request);
    authenticateSso(raw, request.headers.get('x-vincula-timestamp'), request.headers.get('x-vincula-signature'), 'vincula.crm.sso.v1\n');
    const input = parseLaunch(raw);
    return Response.json(await launchSso(supabaseAdmin(), input), { headers });
  } catch (error) {
    return Response.json({ error: 'Vincula session unavailable' }, { status: error instanceof SsoError || error instanceof VinculaLinkError ? error.status : 503, headers });
  }
}
