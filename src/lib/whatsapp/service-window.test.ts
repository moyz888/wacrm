import { describe, expect, it } from "vitest";
import { latestCustomerTimestamp, serviceWindowRemaining } from "./service-window";

describe("WhatsApp customer service window", () => {
  const opened = Date.parse("2026-12-18T16:56:54Z");
  const day = 24 * 60 * 60 * 1000;

  it("expires exactly 24 hours after the latest incoming message", () => {
    expect(serviceWindowRemaining(opened, opened + day - 90_000)).toBe(90_000);
    expect(serviceWindowRemaining(opened, opened + day)).toBe(0);
    expect(serviceWindowRemaining(0, opened)).toBe(0);
  });

  it("reopens on a new incoming message even when realtime events arrive out of order", () => {
    const current = opened + day + 10_000;
    const messages = [
      { conversation_id: "chat", sender_type: "customer", created_at: new Date(current).toISOString() },
      { conversation_id: "chat", sender_type: "customer", created_at: new Date(opened).toISOString() },
      { conversation_id: "chat", sender_type: "agent", created_at: new Date(current + 1000).toISOString() },
      { conversation_id: "other", sender_type: "customer", created_at: new Date(current + 2000).toISOString() },
    ] as const;

    const last = latestCustomerTimestamp(messages, "chat", null);
    expect(last).toBe(current);
    expect(serviceWindowRemaining(last, current + 1000)).toBe(day - 1000);
  });

  it("uses the server timestamp even when the newest message is outside loaded history", () => {
    expect(latestCustomerTimestamp([], "chat", new Date(opened).toISOString())).toBe(opened);
    expect(latestCustomerTimestamp([], "chat", "invalid date")).toBe(0);
  });
});
