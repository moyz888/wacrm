// Browser-safe constants/helpers. No server credentials or Node crypto imports.
export const CRM_HOST = 'crm.vincula.vip';
export const PARENT_ORIGINS = ['https://vincula.vip', 'https://costos-y-proformas-ec.gptzecay.chatgpt.site'];
export const GATE_COOKIE = '__Host-vincula-crm-gate';
export const CONTEXT_COOKIE = '__Host-vincula-crm-context';
export const NONCE_PREFIX = '__Host-vincula-crm-nonce-';
export const CHANNEL = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export type BrowserContext = { parentOrigin: string; channel: string };
export function validContext(value: unknown): value is BrowserContext {
  if (!value || typeof value !== 'object') return false;
  const input = value as BrowserContext;
  return PARENT_ORIGINS.includes(input.parentOrigin) && typeof input.channel === 'string' && CHANNEL.test(input.channel);
}
export function readBrowserContext(value: string | undefined): BrowserContext | null {
  if (!value || value.length > 512) return null;
  try { const input = JSON.parse(decodeURIComponent(value)); return validContext(input) ? input : null; } catch { return null; }
}
export function entryUrl(context?: BrowserContext | null) {
  const input = context && validContext(context) ? context : { parentOrigin: 'https://vincula.vip', channel: crypto.randomUUID() };
  return 'https://crm.vincula.vip/vincula/entry?' + new URLSearchParams(input).toString();
}
export function sessionError(context?: BrowserContext, status = 401) {
  const input = context && validContext(context) ? context : null;
  const message = { type: 'vincula-crm-error', channel: input?.channel || '', message: 'No se pudo abrir el CRM. Vuelve a intentarlo desde Vincula.' };
  const script = `if(window.parent!==window){window.parent.postMessage(${JSON.stringify(message)},${JSON.stringify(input?.parentOrigin || 'https://vincula.vip')});}else{window.location.replace('https://vincula.vip');}`;
  const nonce = crypto.randomUUID().replaceAll('-', '');
  return new Response(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Vincula</title><body><p>Vuelve a Vincula para continuar con el CRM.</p><script nonce="${nonce}">${script}</script></body></html>`, {
    status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; frame-ancestors ${PARENT_ORIGINS.join(' ')}` },
  });
}
export function machineEndpoint(path: string) {
  return path === '/api/whatsapp/webhook' || path === '/api/automations/cron' || path === '/api/flows/cron' ||
    path.startsWith('/api/v1/') || path.startsWith('/api/integrations/vincula/') || path.startsWith('/api/cron/');
}
export function staticEndpoint(path: string) {
  return path.startsWith('/_next/') || path === '/favicon.ico' || /\.(?:svg|png|jpg|jpeg|gif|webp|woff2?|css|js|ico)$/.test(path);
}
