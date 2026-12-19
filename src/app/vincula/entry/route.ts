import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { CHANNEL, CONTEXT_COOKIE, CRM_HOST, GATE_COOKIE, NONCE_PREFIX, PARENT_ORIGINS } from '@/lib/integrations/vincula-sso-browser';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' };
export function HEAD() { return new Response(null, { headers }); }
export function GET(request: Request) {
  const url = new URL(request.url), parentOrigin = url.searchParams.get('parentOrigin') || '', channel = url.searchParams.get('channel') || '';
  if ((request.headers.get('host') || url.host) !== CRM_HOST || !PARENT_ORIGINS.includes(parentOrigin) || !CHANNEL.test(channel) ||
    url.searchParams.getAll('parentOrigin').length !== 1 || url.searchParams.getAll('channel').length !== 1 ||
    [...url.searchParams.keys()].some(key => !['parentOrigin','channel'].includes(key))) return new Response('Acceso no disponible.', { status: 400, headers });
  const challenge = randomBytes(32).toString('hex'), nonce = randomBytes(16).toString('hex');
  const script = `if(window.parent===window){window.location.replace('https://vincula.vip');}else{window.parent.postMessage(${JSON.stringify({ type: 'vincula-crm-ready', channel, challenge })},${JSON.stringify(parentOrigin)});}`;
  const response = new NextResponse(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Conectando con Vincula</title><body><p>Abriendo tu CRM…</p><script nonce="${nonce}">${script}</script></body></html>`, {
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors ${PARENT_ORIGINS.join(' ')}` },
  });
  const options = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/' };
  // A new workspace handshake cannot fall back to a previous tenant's gate.
  response.cookies.set(GATE_COOKIE, '', { ...options, maxAge: 0 });
  response.cookies.set(NONCE_PREFIX + channel, challenge, { ...options, maxAge: 180 });
  response.cookies.set(CONTEXT_COOKIE, JSON.stringify({ parentOrigin, channel }), { ...options, maxAge: 46_800 });
  return response;
}
