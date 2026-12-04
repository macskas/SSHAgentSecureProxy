// electron/electron#52223: on the Wayland portal path Electron names every
// shortcut after Command::AcceleratorToString(), which returns "" for F-keys,
// for keys without Ctrl or Alt and for most punctuation, so such shortcuts
// overwrite each other. Set this to the first Electron release with the fix.
const PORTAL_SHORTCUTS_FIXED_IN = null;

const BACKENDS = ["auto", "electron", "portal"];

const versionParts = function (version) {
    return String(version).split(/[.-]/).slice(0, 3).map((part) => parseInt(part, 10) || 0);
}

const compareVersions = function (a, b) {
    const pa = versionParts(a);
    const pb = versionParts(b);
    for (let i = 0; i < 3; i++) {
        if (pa[i] !== pb[i]) {
            return pa[i] < pb[i] ? -1 : 1;
        }
    }
    return 0;
}

const electronHasPortalFix = function (electronVersion, fixedIn = PORTAL_SHORTCUTS_FIXED_IN) {
    if (!fixedIn) {
        return false;
    }
    return compareVersions(electronVersion, fixedIn) >= 0;
}

const isWaylandSession = function (env) {
    return env.XDG_SESSION_TYPE === "wayland" || Boolean(env.WAYLAND_DISPLAY);
}

const electronRunsOnWayland = function ({ env, ozonePlatform, ozonePlatformHint }) {
    if (ozonePlatform) {
        return ozonePlatform === "wayland";
    }
    if (ozonePlatformHint === "x11") {
        return false;
    }
    return isWaylandSession(env);
}

const chooseHotkeyBackend = function ({
    platform,
    env,
    ozonePlatform = "",
    ozonePlatformHint = "",
    electronVersion,
    setting = "auto",
    fixedIn = PORTAL_SHORTCUTS_FIXED_IN,
}) {
    if (setting === "electron") {
        return { backend: "electron", reason: "controls.hotkey_backend is electron" };
    }
    if (platform !== "linux") {
        return { backend: "electron", reason: `the xdg portal does not exist on ${platform}` };
    }
    if (setting === "portal") {
        return { backend: "portal", reason: "controls.hotkey_backend is portal" };
    }
    if (!isWaylandSession(env)) {
        return { backend: "electron", reason: "not a Wayland session" };
    }
    if (!electronRunsOnWayland({ env, ozonePlatform, ozonePlatformHint })) {
        return { backend: "electron", reason: "electron runs on X11 (XWayland)" };
    }
    if (electronHasPortalFix(electronVersion, fixedIn)) {
        return { backend: "electron", reason: `electron ${electronVersion} names portal shortcuts correctly` };
    }
    return { backend: "portal", reason: `electron ${electronVersion} on Wayland gives F-keys and keys without Ctrl or Alt the same portal shortcut id` };
}

module.exports = {
    BACKENDS,
    PORTAL_SHORTCUTS_FIXED_IN,
    chooseHotkeyBackend,
    compareVersions,
    electronHasPortalFix,
};
