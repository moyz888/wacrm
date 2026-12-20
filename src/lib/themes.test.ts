import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import {
  APPEARANCE_STORAGE_KEY, DEFAULT_MODE, DEFAULT_THEME, MODE_STORAGE_KEY,
  STORAGE_KEY, createAppearanceBootScript, persistAppearancePreferences,
  readAppearancePreferences,
} from "./themes";

function storage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); } };
}
const defaults = { version: 1, theme: "vincula", mode: "light" };
function boot(saved: Pick<Storage, "getItem" | "setItem">) {
  const document = { documentElement: { dataset: {} as Record<string, string> } };
  runInNewContext(createAppearanceBootScript(), { document, localStorage: saved });
  return document.documentElement.dataset;
}

describe("Vincula appearance upgrade", () => {
  it("starts light and replaces the legacy phone defaults before painting", () => {
    expect([DEFAULT_THEME, DEFAULT_MODE]).toEqual(["vincula", "light"]);
    const cases: Record<string, string>[] = [{}, { [STORAGE_KEY]: "violet", [MODE_STORAGE_KEY]: "dark" }];
    for (const initial of cases) {
      const saved = storage(initial);
      expect(readAppearancePreferences(saved)).toEqual(defaults);
      expect(boot(saved)).toEqual({ theme: "vincula", mode: "light" });
      expect(JSON.parse(saved.values.get(APPEARANCE_STORAGE_KEY)!)).toEqual(defaults);
    }
  });

  it("never repeats migration after a deliberate theme and dark-mode choice", () => {
    const saved = storage({ [STORAGE_KEY]: "violet", [MODE_STORAGE_KEY]: "dark" });
    boot(saved);
    expect(persistAppearancePreferences(saved, { theme: "violet", mode: "dark" })).toBe(true);
    expect(boot(saved)).toEqual({ theme: "violet", mode: "dark" });
    expect(readAppearancePreferences(saved)).toEqual({ version: 1, theme: "violet", mode: "dark" });
  });

  it("preserves a clearly custom legacy accent while keeping old keys read-only", () => {
    const saved = storage({ [STORAGE_KEY]: "emerald", [MODE_STORAGE_KEY]: "dark" });
    expect(boot(saved)).toEqual({ theme: "emerald", mode: "dark" });
    persistAppearancePreferences(saved, { theme: "vincula", mode: "light" });
    expect(saved.values.get(STORAGE_KEY)).toBe("emerald");
    expect(saved.values.get(MODE_STORAGE_KEY)).toBe("dark");
  });

  it("uses the same resolver in the boot script and provider fallback for damaged records", () => {
    for (const raw of ["not-json", "[]", "null", '{"version":99,"theme":"violet","mode":"dark"}', '{"version":1,"theme":"missing","mode":"dark"}', '{"version":1,"theme":"vincula","mode":"missing"}']) {
      const saved = storage({ [APPEARANCE_STORAGE_KEY]: raw });
      expect(readAppearancePreferences(saved)).toEqual(defaults);
      expect(boot(saved)).toEqual({ theme: "vincula", mode: "light" });
    }
  });

  it("applies the new appearance even when reading or writing storage is blocked", () => {
    const blocked = { getItem() { throw Error("blocked"); }, setItem() { throw Error("blocked"); } };
    expect(readAppearancePreferences(blocked)).toEqual(defaults);
    expect(boot(blocked)).toEqual({ theme: "vincula", mode: "light" });
    const readable = { getItem: (key: string) => key === APPEARANCE_STORAGE_KEY ? JSON.stringify({ version: 1, theme: "rose", mode: "dark" }) : null, setItem: blocked.setItem };
    expect(boot(readable)).toEqual({ theme: "rose", mode: "dark" });
    expect(persistAppearancePreferences(readable, { theme: "vincula", mode: "light" })).toBe(false);
  });
});
