import { describe, expect, it } from "vitest";
import { parseInboxDeepLink, safeInboxReturnPath } from "./deep-link";

const CONVERSATION = "3d9eb51d-3f32-4d62-a776-34b5283367b4";
const CONTACT = "cc3fbc5d-7cc5-4a18-b514-de35fd3d9462";
const LINE = "52c5b82f-c94f-4d1e-a605-c3c8d908a96c";

describe("inbox deep links", () => {
  it("parses and canonicalizes a conversation identifier", () => {
    expect(parseInboxDeepLink(new URLSearchParams({ c: CONVERSATION.toUpperCase() })))
      .toEqual({ kind: "conversation", conversationId: CONVERSATION });
  });

  it("parses an existing contact with an explicit WhatsApp line", () => {
    expect(parseInboxDeepLink(new URLSearchParams({ contact: CONTACT, line: LINE })))
      .toEqual({ kind: "contact", contactId: CONTACT, lineId: LINE });
  });

  it.each([
    "", "c=bad", "c=", `contact=${CONTACT}`, `line=${LINE}`,
    `contact=${CONTACT}&line=bad`, `c=${CONVERSATION}&contact=${CONTACT}&line=${LINE}`,
    `c=${CONVERSATION}&c=${CONVERSATION}`, `contact=${CONTACT}&contact=${CONTACT}&line=${LINE}`,
    `contact=${CONTACT}&line=${LINE}&line=${LINE}`, `c=&contact=${CONTACT}&line=${LINE}`,
  ])("rejects incomplete, malformed, mixed or repeated identifiers: %s", (query) => {
    expect(parseInboxDeepLink(new URLSearchParams(query))).toBeNull();
  });
});

describe("safe inbox return paths", () => {
  it("rebuilds only supported relative inbox paths", () => {
    expect(safeInboxReturnPath(`/inbox?c=${CONVERSATION}`)).toBe(`/inbox?c=${CONVERSATION}`);
    expect(safeInboxReturnPath(`/inbox?line=${LINE}&contact=${CONTACT.toUpperCase()}`))
      .toBe(`/inbox?contact=${CONTACT}&line=${LINE}`);
  });

  it.each([
    undefined, null, "", "/inbox", "/dashboard", `/inbox/?c=${CONVERSATION}`,
    `https://crm.vincula.vip/inbox?c=${CONVERSATION}`, `//evil.test/inbox?c=${CONVERSATION}`,
    `/\\evil.test/inbox?c=${CONVERSATION}`, `javascript:alert(1)`,
    `/inbox?c=${CONVERSATION}#anything`, `/inbox?c=${CONVERSATION}&next=https://evil.test`,
    `/inbox?c=${CONVERSATION}&c=${CONVERSATION}`, `/inbox?c=${CONVERSATION}&contact=${CONTACT}`,
    `/inbox?contact=${CONTACT}&line=${LINE}&untrusted=1`, `/inbox?c=${CONVERSATION}&`,
  ])("rejects unsafe or unsupported return destinations: %s", (destination) => {
    expect(safeInboxReturnPath(destination)).toBeNull();
  });
});
