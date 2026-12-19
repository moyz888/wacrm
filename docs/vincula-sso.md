# Vincula session entry

Vincula authenticates the person and signs a short-lived launch request on its
backend. CRM never links real email addresses between systems or asks the person
for another password. Every workspace has its own CRM account. Every
workspace/subject pair has a distinct managed Supabase user/profile; a master
visiting a client workspace is an administrator, while its logical client owner
is provisioned first. The verified master seed keeps its existing account/user
and history unchanged.

Review and apply `vincula-sso-schema-review.sql` before deploying this code. CLI
was unavailable, so it is a review draft rather than an invented CLI migration.
The three tables live in a private schema with RLS, no anonymous/authenticated
table grants, and service-role-only RPC wrappers. No private schema exposure in
Supabase Data API settings is needed. The optional `vincula-sso-regression.sql`
checks grant ordering/replay in a rolled-back transaction after schema setup.

## Handshake

1. Load `https://crm.vincula.vip/vincula/entry?parentOrigin=...&channel=UUID`.
   Parent origin must exactly equal `https://vincula.vip` or the original approved
   platform origin. GET sets a Secure/HttpOnly/host-only/SameSite=Lax random nonce
   and posts `{type:'vincula-crm-ready',channel,challenge}` only to that origin.
   HEAD is a readiness probe and sets no cookies.
2. Vincula validates the message origin/source/channel and calls the signed
   server-only `POST /api/integrations/vincula/sso/launch`.
3. Submit the returned opaque ticket and challenge by a browser form POST to the
   exact `consumeUrl`. CRM requires the exact parent Origin and matching nonce
   cookie, consumes the database grant atomically, and checks its user/account.
4. CRM generates a Supabase magic-link token internally without sending email,
   verifies its hashed token server-side, and checks the resulting user/profile.
   No OTP, magic-link URL or Supabase access/refresh token is returned to Vincula.
5. CRM sets an opaque HttpOnly gate cookie and redirects with 303 to the stored,
   validated `/inbox` destination. Consume has no password fallback.

Launch request JSON has exactly these fields:
`issuer,audience,workspaceKey,ownerSubject,subjectKey,actorKey,role,workspaceName,displayName,parentOrigin,returnPath,requestId,issuedAt,expiresAt,challenge`.
Issuer is `https://vincula.vip`, audience `vincula-crm`, keys/challenge are lowercase
64-character hex, and requestId is a UUID. Owner role requires subjectKey equal
to ownerSubject; a different subject may be admin. Signed lifetime is at most
60 seconds. Return paths are `/inbox` or the two UUID-only inbox deep links.

The signer uses `VINCULA_SSO_SECRET` when configured; initially the two authorized
servers may reuse their existing shared Meta App Secret as fallback
(`META_APP_SECRET` in CRM / `WHATSAPP_APP_SECRET` in Vincula). Secrets stay on
the servers. All purposes are strictly separated:

- launch: `vincula.crm.sso.v1\n`
- customer matching: `vincula.crm.links.v1\n`
- revoke: `vincula.crm.sso.revoke.v1\n`

HMAC-SHA256 input is `purpose + timestamp + '\n' + exactRawJson`. Headers are
`x-vincula-timestamp` (epoch ms) and `x-vincula-signature` (`sha256=` + hex).
Signature timestamp tolerance is 120 seconds; signed body expiry is independently
enforced. Raw bodies are limited to 16 KiB. Request IDs and ticket hashes are
unique in the database. Only hashes of tickets/challenges/gates are stored.

## Session lifecycle

The gate lasts at most 12 hours, is bound to the Supabase user and private tenant,
and is checked on interactive CRM pages and cookie-authenticated CRM APIs.
Supabase SSR continues its normal access-token/refresh-token rotation. No timer
silently reloads an active inbox; an expired gate renews through entry on the next
navigation or protected API request. A failed entry posts a channel-bound error
to Vincula. Old standalone Easypanel interactive pages and independent password
forms cannot bypass the gate. Webhooks, API-key v1 routes and authenticated cron
handlers retain their own authentication and are not session-gated.

On Vincula sign-out, call the signed revoke endpoint with exactly
`{actorKey,requestId,issuedAt,expiresAt}`. Database revocation applies across the
actor's tenants. A delayed/replayed old logout only revokes grants issued no later
than that logout; it cannot destroy a newer login. This gate revocation does not
claim instant revocation of already-issued Supabase JWTs or replace table RLS.

Lax cookies support the production `vincula.vip` parent and `crm.vincula.vip`
iframe as the same site. The original platform parent may have third-party-cookie
restrictions; use the production Vincula domain for the SSO flow. Cookie policy
is not weakened to accept an untrusted parent or a missing browser challenge.
