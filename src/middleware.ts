import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { CONTEXT_COOKIE, CRM_HOST, entryUrl, GATE_COOKIE, machineEndpoint, readBrowserContext, staticEndpoint } from '@/lib/integrations/vincula-sso-browser';

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (staticEndpoint(path) || machineEndpoint(path) || path === '/vincula/entry') return NextResponse.next();
  const isApi = path.startsWith('/api/');
  const host = request.headers.get('host') || request.nextUrl.host;
  if (host !== CRM_HOST) {
    return isApi ? NextResponse.json({ error: 'Vincula session required', code: 'VINCULA_SESSION_REQUIRED' }, { status: 401, headers: { 'Cache-Control': 'no-store', 'X-Vincula-Session-Required': '1' } })
      : NextResponse.redirect('https://vincula.vip');
  }
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values) {
        values.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const preserve = (next: NextResponse) => { response.cookies.getAll().forEach(cookie => next.cookies.set(cookie)); return next; };
  let authorized = false;
  try {
    const { data: { user }, error } = await supabase.auth.getUser();
    const gate = request.cookies.get(GATE_COOKIE)?.value;
    if (user && !error && gate && /^[A-Za-z0-9_-]{43}$/.test(gate)) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(gate));
      const gateHash = Array.from(new Uint8Array(digest)).map(value => value.toString(16).padStart(2, '0')).join('');
      const { data, error: gateError } = await supabaseAdmin().rpc('vincula_sso_gate', { p_gate_hash: gateHash, p_user_id: user.id });
      authorized = !gateError && !!data && typeof data.account_id === 'string' && Date.parse(data.expires_at) > Date.now();
    }
  } catch { /* Missing session, gate, backend or configuration fails closed. */ }
  if (['/login','/signup','/forgot-password','/reset-password'].includes(path)) return preserve(NextResponse.redirect('https://vincula.vip'));
  if (!authorized) {
    if (isApi) return preserve(NextResponse.json({ error: 'Vincula session required', code: 'VINCULA_SESSION_REQUIRED' }, { status: 401, headers: { 'Cache-Control': 'no-store', 'X-Vincula-Session-Required': '1' } }));
    return preserve(NextResponse.redirect(entryUrl(readBrowserContext(request.cookies.get(CONTEXT_COOKIE)?.value))));
  }
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'] };
