import { useEffect, useSyncExternalStore } from "react";
import { ENGENTY_FILL, ENGENTY_KIND_FILL, type EngentyKind } from "../engenty/colors";

export type Theme = "light" | "dark";

/** What the visitor picks: light, branded (dark on the engenty's blue) or dark (near-black). */
export type ThemeMode = "light" | "branded" | "dark";

const MODES: readonly string[] = ["light", "branded", "dark"];

const KEY = "wizards.theme";
const GROUND_KEY = "wizards.ground";

/**
 * The colours the branded theme stands on. Each dark one is deep and intense, as the engenty's
 * blue; citron is the one light ground. `stage` is the ground, `accent` the button on it; the
 * tokens they set are in app.css (`[data-ground]`).
 */
export const BRANDED_GROUNDS = [
  { ground: "cobalt", stage: "oklch(34% 0.14 264)", accent: "oklch(70.5% 0.187 39)" },
  { ground: "violet", stage: "oklch(33% 0.17 292)", accent: "oklch(82% 0.16 78)" },
  { ground: "berry", stage: "oklch(36% 0.15 352)", accent: "oklch(82% 0.13 192)" },
  { ground: "petrol", stage: "oklch(36% 0.085 214)", accent: "oklch(74% 0.16 35)" },
  { ground: "emerald", stage: "oklch(35.5% 0.105 158)", accent: "oklch(90% 0.19 118)" },
  { ground: "brick", stage: "oklch(38% 0.145 36)", accent: "oklch(84% 0.09 250)" },
  { ground: "citron", stage: "oklch(90% 0.18 116)", accent: "oklch(23% 0.035 125)" },
] as const;

export type BrandedGround = (typeof BRANDED_GROUNDS)[number]["ground"];

const GROUNDS: readonly string[] = BRANDED_GROUNDS.map((option) => option.ground);
/** The grounds the branded theme shows light on. */
const LIGHT_GROUNDS: readonly BrandedGround[] = ["citron"];
const DEFAULT_GROUND: BrandedGround = "cobalt";
const listeners = new Set<() => void>();
const system = window.matchMedia("(prefers-color-scheme: dark)");

/**
 * The pick shared with engenty's other pages (the account pages): a readable cookie on the site's
 * parent domain holding "light", "branded", "dark" or "system", like the language's
 * (engenty-wizards-manage, apps/studio/src/lib/theme.ts).
 */
const SHARED_COOKIE = "engenty_theme";

function sharedPick(): string | null {
  // A page closed off without its own origin (an AI app's widget, a home's view) has no
  // cookies: reading them throws.
  let cookie = "";
  try {
    cookie = document.cookie;
  } catch {
    return null;
  }
  const raw = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SHARED_COOKIE}=`))
    ?.slice(SHARED_COOKIE.length + 1);
  return raw && (MODES.includes(raw) || raw === "system") ? raw : null;
}

function sharePick(value: ThemeMode | "system") {
  const host = window.location.hostname;
  const labels = host.split(".");
  // app.engenty.ai → engenty.ai, engenty.ai stays itself; localhost and plain addresses keep the host.
  const named = labels.length > 1 && !/^\d+$/.test(labels[labels.length - 1]);
  const parent = named ? (labels.length > 2 ? labels.slice(1).join(".") : host) : "";
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  try {
    // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing in Safari and Firefox
    document.cookie = `${SHARED_COOKIE}=${value}; Path=/; Max-Age=${60 * 60 * 24 * 365}; SameSite=Lax${parent ? `; Domain=${parent}` : ""}${secure}`;
  } catch {
    // No cookies here: the choice stays with this page.
  }
}

/**
 * The visitor's pick: `null` is "follow the OS", chosen on purpose; with no pick at all it is
 * branded.
 */
function stored(): ThemeMode | null {
  try {
    const value = sharedPick() ?? localStorage.getItem(KEY);
    if (value === "system") {
      return null;
    }
    return value && MODES.includes(value) ? (value as ThemeMode) : "branded";
  } catch {
    return "branded";
  }
}

/** The pick, with the OS setting in for "follow the OS": its dark is the branded one. */
function chosen(): ThemeMode {
  return stored() ?? (system.matches ? "branded" : "light");
}

/** The colour the visitor picked for the branded theme, cobalt until then. */
function storedGround(): BrandedGround {
  try {
    const value = localStorage.getItem(GROUND_KEY);
    return value && GROUNDS.includes(value) ? (value as BrandedGround) : DEFAULT_GROUND;
  } catch {
    return DEFAULT_GROUND;
  }
}

/** Pages shown right now that stand on a vivid ground of their own, whatever the theme. */
let grounded = 0;

/** The theme a wizard's look pins while its pages are shown; `null`: the visitor's pick. */
let pinned: Theme | null = null;

/** What a wizard's look shows while the visitor has not picked; `null`: dark, as without a look. */
let preferred: Theme | null = null;

/** What the app around the page shows (an MCP host's light or dark); `null`: no such app. */
let hosted: Theme | null = null;

/** Whether the visitor picked dark, light or the OS setting, here or on engenty's other pages. */
function picked(): boolean {
  try {
    return sharedPick() !== null || localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * The visitor's pick (branded until there is one, or the OS setting if asked); a page on its own
 * ground is always dark, a wizard that sets dark or light shows that, and an app the page is
 * shown in decides before the visitor's pick.
 */
function current(): Theme {
  if (grounded > 0) {
    return "dark";
  }
  if (pinned) {
    return pinned;
  }
  if (hosted) {
    return hosted;
  }
  if (preferred && !picked()) {
    return preferred;
  }
  const mode = chosen();
  return mode === "light" || (mode === "branded" && LIGHT_GROUNDS.includes(storedGround()))
    ? "light"
    : "dark";
}

/**
 * The ground the root stands on while the visitor's branded pick is what shows: not on a page
 * with a vivid ground of its own, a wizard's pinned theme or an app's light or dark.
 */
function shownGround(): BrandedGround | null {
  if (grounded > 0 || pinned || hosted || (preferred && !picked())) {
    return null;
  }
  return chosen() === "branded" ? storedGround() : null;
}

/**
 * Dark pages stand on the engenty's blue unless the visitor picked plain dark; a page on its own
 * vivid ground always does.
 */
function branded(): boolean {
  return grounded > 0 || chosen() !== "dark";
}

/**
 * The browser's toolbar — and the status bar of a wizard on the home screen — takes the page's
 * colour: paper in light, the wizard's stage in dark.
 */
export function syncThemeColor() {
  requestAnimationFrame(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const ctx = document.createElement("canvas").getContext("2d");
    if (!meta || !ctx || !document.body) {
      return;
    }
    // The page colour is oklch; a canvas pixel turns it into the hex a meta tag takes.
    ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    meta.content = `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
  });
}

function apply() {
  const dark = current() === "dark";
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.classList.toggle("branded", branded());
  const ground = shownGround();
  if (ground && ground !== "cobalt") {
    document.documentElement.dataset.ground = ground;
  } else {
    delete document.documentElement.dataset.ground;
  }
  syncThemeColor();
  for (const listener of listeners) {
    listener();
  }
}

system.addEventListener("change", apply);
// What this browser shows here goes to the account pages too, also before anyone picks.
if (!sharedPick()) {
  sharePick(stored() ?? "system");
}
apply();

/** The visitor's pick; `null` leaves it to the OS setting. */
export function setTheme(mode: ThemeMode | null) {
  sharePick(mode ?? "system");
  try {
    localStorage.setItem(KEY, mode ?? "system");
  } catch {
    // the pick only lasts this page then
    const root = document.documentElement;
    root.classList.toggle("dark", mode ? mode !== "light" : current() === "dark");
    root.classList.toggle("branded", mode !== "dark");
    return;
  }
  apply();
}

/** The colour of the branded theme; picking one picks the branded theme too. */
export function setBrandedGround(ground: BrandedGround) {
  try {
    localStorage.setItem(GROUND_KEY, ground);
  } catch {
    // the pick only lasts this page then
  }
  setTheme("branded");
}

/** The colour the visitor picked for the branded theme. */
export function useBrandedGround(): BrandedGround {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, storedGround);
}

/**
 * The app the page is shown in decides light or dark (an MCP host), over the visitor's pick and
 * a wizard's preference; a look with only dark or only light pages still shows them.
 */
export function setHostTheme(theme: Theme | null) {
  hosted = theme;
  apply();
}

/** What the visitor picked, branded until then: `null` follows the OS. */
export function useThemePick(): ThemeMode | null {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, stored);
}

/** The visitor's pick, branded until there is one — also while a page on its own ground shows dark. */
export function usePreferredTheme(): ThemeMode {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, chosen);
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (document.documentElement.classList.contains("dark") ? "dark" : "light"),
  );
}

/** The mode shown right now: light, or dark on the engenty's blue or near-black. */
export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => {
      const root = document.documentElement.classList;
      if (!root.contains("dark")) {
        // A light ground (citron) is the branded theme too.
        return document.documentElement.dataset.ground ? "branded" : "light";
      }
      return root.contains("branded") ? "branded" : "dark";
    },
  );
}

/**
 * Deep fill in an engenty's own hue: the dark theme's page, and the stage a
 * jelly stands on in light. The gel is see-through, so it only reads against
 * an intense, dark colour like this.
 */
export const stageFill = (kind: EngentyKind) =>
  `oklch(from ${ENGENTY_FILL[ENGENTY_KIND_FILL[kind] ?? "cobalt"]} 0.34 calc(c * 0.6) h)`;

/**
 * A page that stands on one vivid colour, like the landing page: while it is shown, the root
 * takes that colour as its stage and the dark tokens derived from it, in either theme. `null`:
 * the page stands on the theme's own paper for now.
 */
export function useGround(color: string | null) {
  useEffect(() => {
    if (!color) {
      return;
    }
    const root = document.documentElement;
    grounded += 1;
    root.style.setProperty("--stage", color);
    apply();
    return () => {
      grounded -= 1;
      root.style.removeProperty("--stage");
      apply();
    };
  }, [color]);
}

/**
 * Dark pages take the colour of the wizard's engenty, unless its brand names a ground of its own
 * (`--brand-stage`, `useRunTheme`). Set on the root, because every surface token derives from
 * `--stage` there.
 */
export function useStage(kind: string | null | undefined) {
  useEffect(() => {
    if (!kind) {
      return;
    }
    const root = document.documentElement;
    root.style.setProperty("--engenty-stage", stageFill(kind as EngentyKind));
    syncThemeColor();
    return () => {
      root.style.removeProperty("--engenty-stage");
      syncThemeColor();
    };
  }, [kind]);
}

/** A wizard's look that prefers dark or light shows it until the visitor picks one. */
export function usePreferredLook(theme: Theme | null) {
  useEffect(() => {
    if (!theme) {
      return;
    }
    preferred = theme;
    apply();
    return () => {
      preferred = null;
      apply();
    };
  }, [theme]);
}

/**
 * A wizard whose look has only dark or only light pages shows them that way while it is shown,
 * whatever the visitor picked; the theme switch then goes away (`useThemePinned`).
 */
export function usePinnedTheme(theme: Theme | null) {
  useEffect(() => {
    if (!theme) {
      return;
    }
    pinned = theme;
    apply();
    return () => {
      pinned = null;
      apply();
    };
  }, [theme]);
}

/** Whether a wizard's look decides dark or light right now. */
export function useThemePinned(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pinned !== null,
  );
}
