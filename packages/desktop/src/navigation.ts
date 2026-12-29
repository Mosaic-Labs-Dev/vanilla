// What the window may load. The renderer shows only the app's own pages,
// served from the core process under vanilla://app/. Anything else is
// refused, and https links open in the student's browser instead.

export const APP_SCHEME = "vanilla";
export const APP_HOST = "app";
export const APP_HOME = `${APP_SCHEME}://${APP_HOST}/`;
/** The settings page, which the main process renders itself because it keeps the key. */
export const SETTINGS_PATH = "/settings";
export const APP_SETTINGS = `${APP_SCHEME}://${APP_HOST}${SETTINGS_PATH}`;
/** The list of saved courses (ADR-0163). */
export const APP_COURSES = `${APP_SCHEME}://${APP_HOST}/courses`;
/** The shared first-open screen (#122): exam date and lesson richness. */
export const FIRST_OPEN_PATH = "/first-open";
export const APP_FIRST_OPEN = `${APP_SCHEME}://${APP_HOST}${FIRST_OPEN_PATH}`;

/** The page the window opens on: settings first while no key is saved, else the course. */
export function startUrl(keySaved: boolean): string {
  return keySaved ? APP_HOME : APP_SETTINGS;
}

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** True for the app's own pages, which the window may show and which may call IPC. */
export function isAppUrl(url: string): boolean {
  const parsed = parse(url);
  return (
    parsed !== null &&
    parsed.protocol === `${APP_SCHEME}:` &&
    parsed.host === APP_HOST &&
    parsed.username === "" &&
    parsed.password === ""
  );
}

/** The link to hand to the system browser, or null if it should not be opened at all. */
export function externalUrl(url: string): string | null {
  const parsed = parse(url);
  if (!parsed || parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  return parsed.href;
}
