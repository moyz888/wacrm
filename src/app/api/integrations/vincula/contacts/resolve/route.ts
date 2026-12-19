import { supabaseAdmin } from '@/lib/flows/admin-client';
import {
  parseVinculaLinkRequest,
  readVinculaLinkBody,
  resolveVinculaLinks,
  VinculaLinkError,
} from '@/lib/integrations/vincula-links';
import { authenticateSso, SsoError } from '@/lib/integrations/vincula-sso';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

export async function POST(request: Request) {
  try {
    const rawBody = await readVinculaLinkBody(request);
    authenticateSso(
      rawBody,
      request.headers.get('x-vincula-timestamp'),
      request.headers.get('x-vincula-signature'),
      'vincula.crm.links.v1\n',
    );
    const input = parseVinculaLinkRequest(rawBody);
    const result = await resolveVinculaLinks(supabaseAdmin(), input);
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof VinculaLinkError || error instanceof SsoError) {
      return Response.json({ error: error.message }, { status: error.status, headers });
    }
    // Do not log request bodies, phone numbers, signatures or database errors.
    return Response.json({ error: 'Integration unavailable' }, { status: 503, headers });
  }
}
