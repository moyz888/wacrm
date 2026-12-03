# Several WhatsApp numbers in one inbox

An account can connect multiple business numbers in Settings → WhatsApp. Use the number selector to inspect, test or edit one line, or choose “Añadir número”. A new line can reuse an existing same-account Meta credential if Meta grants that credential access to the new phone. Tokens remain encrypted; they are never returned as plaintext by this operation.

Each conversation belongs to a WhatsApp configuration. The same customer can have a separate conversation on each business number. The inbox labels the receiving number and can filter by number. Replies from agents, AI, flows, automations and reactions use the conversation’s line. Media downloads resolve their token through the owning conversation. Contacts and the account’s AI configuration remain shared.

The oldest configured line is the default for account-wide template administration, broadcasts and newly initiated chats. The public message API and contact-send endpoint accept an optional `whatsapp_config_id` when initiating through a different line. Existing conversations always retain their original line.

## Deployment order

1. Apply `20261203165329_multi_number_whatsapp.sql`. It backfills existing conversations, keeps global phone ownership unique, adds tenant and history protections, and isolates active flows by conversation. It does not delete messages or conversations or change encryption keys.
2. Deploy the application before adding another configuration. The old application assumes one configuration per account and cannot operate with multiple rows.
3. Verify both phone IDs, access rights, WABA membership, app subscription and the app’s `messages` webhook field, then add the second configuration.
4. Test real inbound messages and delivered replies independently on both numbers. A successful empty signed request only verifies callback delivery and signatures.

A configured line with conversation history cannot be deleted or moved to another account. Repair its access token in place. Do not run the obsolete contact-only conversation merge: the migration removes that function because it would combine chats from different business numbers.

Keep any existing webhook relay/fan-out integration. Adding a number to the same Meta app does not require replacing the app callback.
