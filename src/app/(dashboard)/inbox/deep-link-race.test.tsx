import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  effects: [] as { run: () => void | (() => void); deps?: readonly unknown[] }[],
  setters: [] as ReturnType<typeof vi.fn>[],
  params: new URLSearchParams(),
  replace: vi.fn(),
  lookup: vi.fn(),
  fetch: vi.fn(),
  error: vi.fn(),
  List: function ConversationList() { return null; },
  Thread: function MessageThread() { return null; },
}));

// Exercise the page's real event handlers/effects with a deliberately paused
// database response. No effect cleanup runs until after the race assertion.
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState(initial: unknown) {
    const setter = vi.fn();
    h.setters.push(setter);
    return [typeof initial === 'function' ? initial() : initial, setter];
  },
  useRef: (initial: unknown) => ({ current: initial }),
  useCallback: (callback: unknown) => callback,
  useEffect: (run: () => void | (() => void), deps?: readonly unknown[]) => { h.effects.push({ run, deps }); },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: h.replace }), useSearchParams: () => h.params }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/hooks/use-realtime', () => ({ useRealtime: () => ({ isConnected: false }) }));
vi.mock('@/components/inbox/conversation-list', () => ({ ConversationList: h.List }));
vi.mock('@/components/inbox/message-thread', () => ({ MessageThread: h.Thread }));
vi.mock('@/components/inbox/contact-sidebar', () => ({ ContactSidebar: () => null }));
vi.mock('sonner', () => ({ toast: { error: h.error } }));
vi.mock('@/lib/inbox/conversations', () => ({ CONVERSATION_SELECT: 'id,contact', normalizeConversation: (value: unknown) => value }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const query = { select: () => query, eq: () => query, maybeSingle: h.lookup };
    return { from: () => query };
  },
}));

import InboxPage from './page';

const A = '3d9eb51d-3f32-4d62-a776-34b5283367b4';
const B = '4d9eb51d-3f32-4d62-a776-34b5283367b4';
const CONTACT = 'cc3fbc5d-7cc5-4a18-b514-de35fd3d9462';
const LINE = '52c5b82f-c94f-4d1e-a605-c3c8d908a96c';
const conversation = (id: string) => ({ id, contact: null, unread_count: 0 });
type Element = ReactElement<{ children?: unknown; [key: string]: unknown }>;
function findElement(value: unknown, type: unknown): Element | null {
  if (Array.isArray(value)) {
    for (const child of value) { const found = findElement(child, type); if (found) return found; }
    return null;
  }
  if (!value || typeof value !== 'object' || !('props' in value)) return null;
  const element = value as Element;
  return element.type === type ? element : findElement(element.props.children, type);
}
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

beforeEach(() => {
  vi.clearAllMocks();
  h.effects = [];
  h.setters = [];
  h.fetch.mockResolvedValue(Response.json({ conversationId: A }));
  vi.stubGlobal('fetch', h.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe.each(['conversation', 'contact'] as const)('%s deep-link response race', mode => {
  async function start() {
    h.params = new URLSearchParams(mode === 'conversation' ? { c: A } : { contact: CONTACT, line: LINE });
    let complete!: (result: { data: ReturnType<typeof conversation>; error: null }) => void;
    h.lookup.mockReturnValue(new Promise(resolve => { complete = resolve; }));
    const wrapper = InboxPage() as ReactElement<{ children: ReactElement }>;
    const render = wrapper.props.children.type as () => Element;
    const tree = render();
    const list = findElement(tree, h.List)!;
    const thread = findElement(tree, h.Thread)!;
    const target = mode === 'conversation' ? A : CONTACT;
    const effect = h.effects.find(item => item.deps?.[0] === target)!;
    const cleanup = effect.run();
    await flush();
    expect(h.lookup).toHaveBeenCalledTimes(1);
    return {
      select: list.props.onSelect as (value: ReturnType<typeof conversation>) => void,
      back: thread.props.onBack as () => void,
      cleanup,
      complete: async () => { complete({ data: conversation(A), error: null }); await flush(); },
    };
  }

  it('keeps a newer user selection when A resolves before React cleans up A', async () => {
    const test = await start();
    test.select(conversation(B));
    await test.complete();
    expect(h.setters[1].mock.calls).toEqual([[conversation(B)]]);
    expect(h.replace.mock.calls).toEqual([[`/inbox?c=${B}`, { scroll: false }]]);
    expect(h.error).not.toHaveBeenCalled();
    if (typeof test.cleanup === 'function') test.cleanup();
  });

  it('does not reopen A after selecting B and returning to the list before cleanup', async () => {
    const test = await start();
    test.select(conversation(B));
    test.back();
    await test.complete();
    expect(h.setters[1].mock.calls).toEqual([[conversation(B)], [null]]);
    expect(h.replace).toHaveBeenLastCalledWith('/inbox', { scroll: false });
    expect(h.error).not.toHaveBeenCalled();
    if (typeof test.cleanup === 'function') test.cleanup();
  });

  it('still opens A when no later selection has invalidated the request', async () => {
    const test = await start();
    await test.complete();
    expect(h.setters[1].mock.calls).toEqual([[conversation(A)]]);
    expect(h.replace).toHaveBeenCalledWith(`/inbox?c=${A}`, { scroll: false });
    if (typeof test.cleanup === 'function') test.cleanup();
  });
});
