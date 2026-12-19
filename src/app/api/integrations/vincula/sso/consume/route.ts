import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { readVinculaLinkBody, VinculaLinkError } from '@/lib/integrations/vincula-links';
import { CRM_ORIGIN, consumeSso, parseConsume, SSO_CONTEXT_COOKIE, SSO_GATE_COOKIE, SSO_GATE_SECONDS, SsoError } from '@/lib/integrations/vincula-sso';
import { readBrowserContext, sessionError } from '@/lib/integrations/vincula-sso-browser';
export const runtime = 'nodejs';
export async function POST(request: Request) {
  let context: ReturnType<typeof parseConsume> | undefined;
  try {
    if ((request.headers.get('host') || new URL(request.url).host) !== 'crm.vincula.vip') throw new SsoError(403);
    const raw = await readVinculaLinkBody(request);
    context = parseConsume(raw, request.headers.get('cookie'), request.headers.get('origin'));
    const result = await consumeSso(supabaseAdmin(), await createClient(), context);
    const response = NextResponse.redirect(CRM_ORIGIN + result.returnPath, 303);
    const options = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/', maxAge: SSO_GATE_SECONDS };
    response.cookies.set(SSO_GATE_COOKIE, result.gate, { ...options, expires: new Date(result.expiresAt) });
    response.cookies.set(SSO_CONTEXT_COOKIE, JSON.stringify({ parentOrigin: context.parentOrigin, channel: context.channel }), { ...options, maxAge: SSO_GATE_SECONDS + 3600 });
    response.cookies.set(context.nonceName, '', { ...options, maxAge: 0 });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    const rawContext = request.headers.get('cookie')?.split(';').map(value => value.trim()).find(value => value.startsWith(SSO_CONTEXT_COOKIE + '='))?.slice(SSO_CONTEXT_COOKIE.length + 1);
    return sessionError(context || readBrowserContext(rawContext) || undefined, error instanceof SsoError || error instanceof VinculaLinkError ? error.status : 503);
  }
}
