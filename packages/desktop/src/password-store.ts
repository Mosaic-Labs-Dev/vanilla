// Which Linux credential store Electron should use (#872).
//
// Chromium picks the store from the desktop's name. On a desktop it doesn't
// recognise (Hyprland, sway, niri) it uses a hardcoded password without trying
// the keyring, and KeyStore refuses that. Every desktop it does recognise,
// apart from KDE, uses the Secret Service, so ask for that everywhere but KDE.
// With no Secret Service running, encryption is unavailable and no key is saved.

/** Electron's switch for choosing the store (docs/api/safe-storage.md, v45.7.0). */
export const PASSWORD_STORE_SWITCH = "password-store";

/** The store to ask for, or null to leave the choice to Electron. */
export function linuxPasswordStore(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  /** True when the switch was given on the command line; that choice stands. */
  chosen: boolean,
): "gnome-libsecret" | null {
  if (platform !== "linux" || chosen) return null;
  const kde =
    (env.XDG_CURRENT_DESKTOP ?? "").split(":").some((name) => name.trim() === "KDE") ||
    (env.DESKTOP_SESSION ?? "").startsWith("kde") ||
    env.KDE_FULL_SESSION !== undefined;
  return kde ? null : "gnome-libsecret";
}
