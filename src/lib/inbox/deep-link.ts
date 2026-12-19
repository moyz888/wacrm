export type InboxDeepLink =
  | { kind: "conversation"; conversationId: string }
  | { kind: "contact"; contactId: string; lineId: string };

type SearchParams = {
  get(name: string): string | null;
  getAll?(name: string): string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK_PARAMS = ["c", "contact", "line"] as const;

/** Parse identifiers only; a deep link never grants access to their records. */
export function parseInboxDeepLink(params: SearchParams): InboxDeepLink | null {
  if (params.getAll && LINK_PARAMS.some((name) => params.getAll!(name).length > 1)) {
    return null;
  }

  const conversationId = params.get("c");
  const contactId = params.get("contact");
  const lineId = params.get("line");
  if (conversationId !== null) {
    return contactId === null && lineId === null && UUID.test(conversationId)
      ? { kind: "conversation", conversationId: conversationId.toLowerCase() }
      : null;
  }
  return contactId !== null && lineId !== null && UUID.test(contactId) && UUID.test(lineId)
    ? { kind: "contact", contactId: contactId.toLowerCase(), lineId: lineId.toLowerCase() }
    : null;
}

/**
 * Rebuild the two supported inbox URLs instead of accepting a general redirect.
 * This helper is shared by middleware and the password login client.
 */
export function safeInboxReturnPath(input: string | null | undefined): string | null {
  if (!input || input.length > 512 || !input.startsWith("/inbox?") || input.includes("#")) {
    return null;
  }
  const query = input.slice("/inbox?".length);
  if (query.split("&").some((part) => !part)) return null;
  const params = new URLSearchParams(query);
  if ([...params.keys()].some((key) => !LINK_PARAMS.includes(key as typeof LINK_PARAMS[number]))) {
    return null;
  }
  const link = parseInboxDeepLink(params);
  if (!link) return null;
  return link.kind === "conversation"
    ? `/inbox?c=${link.conversationId}`
    : `/inbox?contact=${link.contactId}&line=${link.lineId}`;
}
