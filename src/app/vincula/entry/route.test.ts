import { describe, expect, it } from 'vitest';
import type { NextResponse } from 'next/server';
import { GET, HEAD } from './route';
import { NONCE_PREFIX, readBrowserContext } from '@/lib/integrations/vincula-sso-browser';
const channel = 'cc3fbc5d-7cc5-4a18-b514-de35fd3d9462';
const origin = 'https://vincula.vip';
const url = 'https://crm.vincula.vip/vincula/entry?' + new URLSearchParams({ parentOrigin: origin, channel });
describe('browser-bound Vincula entry', () => {
  it('answers readiness HEAD without creating any cookie or nonce', () => {
    const result = HEAD();
    expect(result.status).toBe(200);
    expect(result.headers.get('set-cookie')).toBeNull();
  });
  it('issues only a secure HttpOnly host nonce and sends it to the exact parent/channel', async () => {
    const result = GET(new Request(url)) as NextResponse;
    const nonce = result.cookies.get(NONCE_PREFIX + channel)!;
    expect(nonce.value).toMatch(/^[a-f0-9]{64}$/);
    expect(nonce).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 180 });
    expect(nonce).not.toHaveProperty('domain');
    const html = await result.text();
    expect(html).toContain(JSON.stringify({ type: 'vincula-crm-ready', channel, challenge: nonce.value }));
    expect(html).toContain(JSON.stringify(origin));
    expect(html).not.toContain("postMessage('*')");
    const raw = result.cookies.get('__Host-vincula-crm-context')!.value;
    expect(readBrowserContext(raw)).toEqual({ parentOrigin: origin, channel });
    expect(result.headers.get('cache-control')).toBe('no-store');
  });
  it('rejects foreign hosts/origins, duplicate fields and invalid channels', () => {
    for (const bad of [url.replace('crm.vincula.vip','other.test'), url.replace('vincula.vip&','evil.test&'), url + '&channel=' + channel,
      url.replace(channel, 'bad'), url + '&extra=1']) expect(GET(new Request(bad)).status).toBe(400);
  });
});
