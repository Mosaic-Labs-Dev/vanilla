import { describe, expect, it } from "vitest";
import { linuxPasswordStore } from "../src/password-store.js";

describe("linuxPasswordStore", () => {
  it.each(["Hyprland", "sway", "niri", "GNOME", "ubuntu:GNOME", undefined])(
    "asks for the Secret Service on %s",
    (desktop) => {
      const env = desktop === undefined ? {} : { XDG_CURRENT_DESKTOP: desktop };
      expect(linuxPasswordStore("linux", env, false)).toBe("gnome-libsecret");
    },
  );

  it.each([
    { XDG_CURRENT_DESKTOP: "KDE" },
    { DESKTOP_SESSION: "kde-plasma" },
    { KDE_FULL_SESSION: "true" },
  ])("leaves KDE to Electron, which uses KWallet: %o", (env) => {
    expect(linuxPasswordStore("linux", env, false)).toBeNull();
  });

  it("keeps a store given on the command line", () => {
    expect(linuxPasswordStore("linux", { XDG_CURRENT_DESKTOP: "Hyprland" }, true)).toBeNull();
  });

  it("does nothing on other systems", () => {
    expect(linuxPasswordStore("darwin", {}, false)).toBeNull();
    expect(linuxPasswordStore("win32", {}, false)).toBeNull();
  });
});
