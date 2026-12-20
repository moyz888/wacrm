import type { ReactElement } from "react";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ effects: [] as Array<() => void | (() => void)>, setters: [] as ReturnType<typeof vi.fn>[] }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useState(initial: unknown) { const setter = vi.fn(); h.setters.push(setter); return [typeof initial === "function" ? initial() : initial, setter]; },
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void | (() => void)) => { h.effects.push(effect); },
}));

import { ThemeProvider } from "./use-theme";
import { APPEARANCE_STORAGE_KEY, MODE_STORAGE_KEY, STORAGE_KEY, createAppearanceBootScript, type Mode, type ThemeId } from "@/lib/themes";

type Controls = { theme: ThemeId; mode: Mode; setTheme: (theme: ThemeId) => void; setMode: (mode: Mode) => void };
let cleanups: Array<void | (() => void)> = [];
function start(failWrites = false) {
  const values = new Map<string, string>([[STORAGE_KEY, "violet"], [MODE_STORAGE_KEY, "dark"]]);
  const saved = { getItem: (key: string) => values.get(key) ?? null, setItem: vi.fn((key: string, value: string) => { if (failWrites) throw Error("blocked"); values.set(key, value); }) };
  const document = { documentElement: { dataset: {} as Record<string, string> } }, window = new EventTarget();
  runInNewContext(createAppearanceBootScript(), { document, localStorage: saved });
  vi.stubGlobal("document", document); vi.stubGlobal("window", window); vi.stubGlobal("localStorage", saved);
  const element = ThemeProvider({ children: null }) as ReactElement<{ value: Controls }>;
  cleanups = h.effects.map(effect => effect()); saved.setItem.mockClear();
  return { controls: element.props.value, values, saved, dataset: document.documentElement.dataset, event(key: string | null) { window.dispatchEvent(Object.assign(new Event("storage"), { key })); } };
}
beforeEach(() => { h.effects = []; h.setters = []; });
afterEach(() => { for (const cleanup of cleanups) cleanup?.(); cleanups = []; vi.unstubAllGlobals(); });

describe("appearance controls after migration", () => {
  it("keeps both intentional changes in one atomic record, even before a rerender", () => {
    const view = start(); expect([view.controls.theme, view.controls.mode]).toEqual(["vincula", "light"]);
    view.controls.setTheme("violet"); view.controls.setMode("dark");
    expect(view.dataset).toEqual({ theme: "violet", mode: "dark" });
    expect(JSON.parse(view.values.get(APPEARANCE_STORAGE_KEY)!)).toEqual({ version: 1, theme: "violet", mode: "dark" });
    expect(view.saved.setItem.mock.calls.every(([key]) => key === APPEARANCE_STORAGE_KEY)).toBe(true);
  });

  it("updates the pair from another tab and ignores old-version key changes", () => {
    const view = start();
    view.values.set(APPEARANCE_STORAGE_KEY, JSON.stringify({ version: 1, theme: "cobalt", mode: "dark" })); view.event(APPEARANCE_STORAGE_KEY);
    expect(view.dataset).toEqual({ theme: "cobalt", mode: "dark" });
    expect(h.setters[0]).toHaveBeenLastCalledWith("cobalt"); expect(h.setters[1]).toHaveBeenLastCalledWith("dark");
    h.setters.forEach(setter => setter.mockClear()); view.values.set(STORAGE_KEY, "rose"); view.event(STORAGE_KEY);
    expect(h.setters.every(setter => setter.mock.calls.length === 0)).toBe(true);
  });

  it("keeps the selected appearance in memory and DOM when persistence fails", () => {
    const view = start(true);
    expect(() => { view.controls.setTheme("emerald"); view.controls.setMode("dark"); }).not.toThrow();
    expect(view.dataset).toEqual({ theme: "emerald", mode: "dark" });
    expect(h.setters[0]).toHaveBeenLastCalledWith("emerald"); expect(h.setters[1]).toHaveBeenLastCalledWith("dark");
  });
});
