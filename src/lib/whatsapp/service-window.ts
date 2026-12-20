import type { Message } from "@/types";

const WINDOW_MS = 24 * 60 * 60 * 1000;

export function latestCustomerTimestamp(
  messages: readonly Pick<Message, "conversation_id" | "sender_type" | "created_at">[],
  conversationId: string | undefined,
  latestOnServer: string | null,
): number {
  let latest = latestOnServer ? Date.parse(latestOnServer) : 0;
  if (!Number.isFinite(latest)) latest = 0;

  for (const message of messages) {
    if (message.conversation_id !== conversationId || message.sender_type !== "customer") continue;
    const timestamp = Date.parse(message.created_at);
    if (timestamp > latest) latest = timestamp;
  }

  return latest;
}

export function serviceWindowRemaining(lastCustomerTimestamp: number, now: number): number {
  if (!lastCustomerTimestamp) return 0;
  return Math.min(WINDOW_MS, Math.max(0, lastCustomerTimestamp + WINDOW_MS - now));
}
