# Vincula Clientes ↔ CRM

The bridge matches existing CRM contacts without creating contacts, conversations,
messages or automations. It resolves the CRM account only through the private SSO
tenant mapping for the signed `workspaceKey`, and requires the exact Meta
phone-number ID and WABA configured on that account. The verified master seed
preserves account `9bcc9e00-3dba-44d3-ac18-b5a4a280a6f1`. Other tenants cannot use it.

## Server-only matching

`POST /api/integrations/vincula/contacts/resolve`

Raw JSON body:

```json
{"workspaceKey":"4ca5b553b0e45fc2d3e0e1df2d2e64f70d1b5ecdbd7f343216eb0a118e44a08b","phoneNumberId":"1378842461984528","businessAccountId":"966745786487665","phones":["593900000001"]}
```

`phones` contains 0–50 canonical international numbers as digits (7–15 digits,
no leading zero). The caller normalizes local Ecuador numbers before sending.
Duplicates are collapsed. Unknown fields, formatted numbers and bodies over
16 KiB are rejected.

Headers:

- `x-vincula-timestamp`: current epoch milliseconds, as a 13-digit string.
- `x-vincula-signature`: `sha256=` followed by the hex HMAC-SHA256 of
  `"vincula.crm.links.v1\n" + timestamp + "\n" + rawBody`, using the existing
  server-only `VINCULA_SSO_SECRET`, with the existing shared `META_APP_SECRET` as
  fallback when a dedicated override is absent. Both clocks must be within 120 seconds.

Vincula must sign this only on its backend, after checking the current user's
business and configured WhatsApp line. Never expose the shared secret in client
JavaScript or accept an account, arbitrary destination, or phone list from an
unauthenticated user. Responses are `Cache-Control: no-store`.

Response:

```json
{
  "phoneNumberId":"1378842461984528",
  "businessAccountId":"966745786487665",
  "links":[{
    "phone":"593900000001",
    "contactId":"00000000-0000-4000-8000-000000000001",
    "conversationId":null,
    "whatsappConfigId":"00000000-0000-4000-8000-000000000002",
    "unreadCount":0
  }]
}
```

Only exact `contacts.phone_normalized` matches within the privately mapped account are
returned. A suffix or matching name is insufficient. Ambiguous legacy duplicate
contacts are skipped. A contact with no conversation on the requested line has
`conversationId: null` and `unreadCount: 0`. No contact names, message text or
credentials are returned. Invalid authentication returns 401, unavailable line
403, invalid input 400, oversized body 413, and backend failure 503.

## Opening an existing match

Navigate the existing CRM iframe to one of:

- `/inbox?c=<conversation UUID>` when a conversation already exists.
- `/inbox?contact=<contact UUID>&line=<WhatsApp config UUID>` otherwise.

Only UUID identifiers are accepted. Sign-in preserves these two narrow inbox
destinations; arbitrary redirect URLs are rejected. The link grants no access:
the CRM session, account checks and RLS still apply.

The contact-only page calls `POST /api/inbox/conversations/open` from the same
origin with `{contactId, whatsappConfigId}`. It verifies the existing contact and
line within the authenticated account, returns an existing thread, or creates
only a conversation for an agent/admin/owner. Read-only viewers can open existing
threads but cannot create one. Creation handles the existing uniqueness race and
never sends a WhatsApp message or creates/modifies a contact.

The existing Meta webhook routing and CRM AI/automation behavior are unchanged.
Matching cannot discover a contact that never reached the CRM; enabling other
business webhook delivery is a separate integration decision.
