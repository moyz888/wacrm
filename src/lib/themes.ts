/**
 * Single source of truth for the color-theme catalog.
 *
 * The CSS variables themselves live in `src/app/globals.css` under
 * `html[data-theme="..."]` blocks — that file is the one we paste
 * theme tokens into. This module only carries the metadata the UI
 * (settings picker, no-flash boot script) needs.
 *
 * Adding a new theme is a two-step change:
 *   1. Append the new `html[data-theme="<id>"]` block in globals.css
 *      with every token from an existing theme (use violet as the
 *      shape reference).
 *   2. Add an entry below. The order here drives the picker grid.
 */

export const THEME_IDS = [
  "vincula",
  "violet",
  "emerald",
  "cobalt",
  "amber",
  "rose",
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME: ThemeId = "vincula";

export const STORAGE_KEY = "wacrm.theme";

/**
 * MODE — the light/dark dimension, orthogonal to the accent theme.
 *
 * The CSS variables live in `src/app/globals.css` under
 * `html[data-mode="..."]` blocks (neutral surfaces only). Applied
 * at runtime via `document.documentElement.dataset.mode`. Vincula starts
 * in light mode; a deliberate later choice is kept on this device.
 *
 * Persisted under its own localStorage key so it composes freely
 * with the accent choice (you can run Violet-light or Violet-dark).
 */
export const MODES = ["light", "dark"] as const;

export type Mode = (typeof MODES)[number];

export const DEFAULT_MODE: Mode = "light";

export const MODE_STORAGE_KEY = "wacrm.mode";

export function isMode(value: unknown): value is Mode {
  return (
    typeof value === "string" && (MODES as ReadonlyArray<string>).includes(value)
  );
}

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  tagline: string;
  /**
   * Static swatch color for the picker chip. Hard-coded so the boot
   * script / picker cards don't need a getComputedStyle round trip
   * before the page settles. Must mirror `--primary` of the same
   * theme in globals.css.
   */
  swatch: string;
}

export const THEMES: ReadonlyArray<ThemeMeta> = [
  {
    id: "vincula",
    name: "Vincula",
    tagline: "Índigo y turquesa, como el resto de Vincula.",
    swatch: "#443d83",
  },
  {
    id: "violet",
    name: "Violet",
    tagline: "A vivid violet accent.",
    swatch: "oklch(0.526 0.247 293)",
  },
  {
    id: "emerald",
    name: "Emerald",
    tagline: "Growth-coded, nods at messaging without copying WhatsApp green.",
    swatch: "oklch(0.62 0.16 162)",
  },
  {
    id: "cobalt",
    name: "Cobalt",
    tagline: "Clean B2B-SaaS blue — calm and product-y.",
    swatch: "oklch(0.585 0.2 254)",
  },
  {
    id: "amber",
    name: "Amber",
    tagline: "Warm and friendly — feels good for SMB teams.",
    swatch: "oklch(0.745 0.16 65)",
  },
  {
    id: "rose",
    name: "Rose",
    tagline: "Bold and modern — D2C, creator-economy, lifestyle.",
    swatch: "oklch(0.645 0.22 16)",
  },
];

export function isThemeId(value: unknown): value is ThemeId {
  return (
    typeof value === "string" &&
    (THEME_IDS as ReadonlyArray<string>).includes(value)
  );
}

// One atomic record distinguishes legacy defaults from an intentional choice
// made after the Vincula upgrade. The old two keys are read-only migration inputs.
export const APPEARANCE_STORAGE_KEY = "vincula.crm.appearance.v1";
export interface AppearancePreferences {
  version: 1;
  theme: ThemeId;
  mode: Mode;
}

const appearanceConfig = {
  version: 1 as const,
  themes: THEME_IDS as readonly string[],
  modes: MODES as readonly string[],
  defaultTheme: DEFAULT_THEME,
  defaultMode: DEFAULT_MODE,
};

// Self-contained on purpose: the exact same resolver is serialized into the
// before-paint boot script, so migration and React cannot disagree.
function selectAppearance(
  raw: string | null,
  legacyTheme: string | null,
  legacyMode: string | null,
  config: typeof appearanceConfig,
): AppearancePreferences {
  try {
    const saved = JSON.parse(raw || "null");
    if (
      saved && saved.version === config.version &&
      config.themes.indexOf(saved.theme) !== -1 &&
      config.modes.indexOf(saved.mode) !== -1
    ) return { version: 1, theme: saved.theme, mode: saved.mode };
  } catch { /* A damaged preference falls back to a safe migration. */ }
  const customTheme = legacyTheme && legacyTheme !== "violet" &&
    config.themes.indexOf(legacyTheme) !== -1;
  return {
    version: 1,
    theme: customTheme ? legacyTheme as ThemeId : config.defaultTheme,
    mode: customTheme && config.modes.indexOf(legacyMode || "") !== -1
      ? legacyMode as Mode : config.defaultMode,
  };
}

export function readAppearancePreferences(storage: Pick<Storage, "getItem">): AppearancePreferences {
  try {
    return selectAppearance(
      storage.getItem(APPEARANCE_STORAGE_KEY),
      storage.getItem(STORAGE_KEY),
      storage.getItem(MODE_STORAGE_KEY),
      appearanceConfig,
    );
  } catch {
    return { version: 1, theme: DEFAULT_THEME, mode: DEFAULT_MODE };
  }
}

export function persistAppearancePreferences(
  storage: Pick<Storage, "setItem">,
  value: Pick<AppearancePreferences, "theme" | "mode">,
): boolean {
  try {
    storage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ version: 1, theme: value.theme, mode: value.mode }));
    return true;
  } catch { return false; }
}

export function createAppearanceBootScript(): string {
  return `(function(){
    var d=document.documentElement;
    var c=${JSON.stringify(appearanceConfig)};
    var preferences={version:1,theme:c.defaultTheme,mode:c.defaultMode};
    try{preferences=(${selectAppearance.toString()})(localStorage.getItem(${JSON.stringify(APPEARANCE_STORAGE_KEY)}),localStorage.getItem(${JSON.stringify(STORAGE_KEY)}),localStorage.getItem(${JSON.stringify(MODE_STORAGE_KEY)}),c);}catch(_e){}
    d.dataset.theme=preferences.theme;d.dataset.mode=preferences.mode;
    try{localStorage.setItem(${JSON.stringify(APPEARANCE_STORAGE_KEY)},JSON.stringify(preferences));}catch(_e){}
  })();`;
}
