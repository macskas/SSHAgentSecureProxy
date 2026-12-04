const fs = require("fs");
const os = require("os");
const path = require("path");

const DESKTOP_ID = "ssh-agent-secure-ui";
const MARKER = "X-SSHAgentSecureUI-Generated=true";

const quoteExec = (file) => `"${file.replace(/(["`$\\])/g, "\\$1")}"`;

const desktopEntryContent = function (appImage, iconPath) {
    return [
        "[Desktop Entry]",
        "Type=Application",
        "Name=SSHAgentSecureUI",
        "Comment=SSH agent proxy that asks before every signature",
        `TryExec=${appImage}`,
        `Exec=${quoteExec(appImage)}`,
        `Icon=${iconPath || DESKTOP_ID}`,
        "Terminal=false",
        "Categories=Utility;",
        `StartupWMClass=${DESKTOP_ID}`,
        MARKER,
        "",
    ].join("\n");
}

const writeIfChanged = function (file, content) {
    let current = null;
    try {
        current = fs.readFileSync(file);
    } catch (e) {
        current = null;
    }
    if (current && Buffer.compare(current, Buffer.from(content)) === 0) {
        return false;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, file);
    return current === null ? "created" : "updated";
}

const ensureDesktopEntry = function ({ appImage, iconFile, env = process.env, home = os.homedir() }) {
    if (!appImage || !path.isAbsolute(appImage)) {
        return { status: "skipped" };
    }
    const dataHome = env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home, ".local", "share");
    const desktopFile = path.join(dataHome, "applications", `${DESKTOP_ID}.desktop`);

    let existing = null;
    try {
        existing = fs.readFileSync(desktopFile, "utf8");
    } catch (e) {
        existing = null;
    }
    if (existing !== null && !existing.includes(MARKER)) {
        return { status: "foreign", file: desktopFile };
    }

    let iconPath = null;
    if (iconFile) {
        iconPath = path.join(dataHome, "icons", "hicolor", "512x512", "apps", `${DESKTOP_ID}.png`);
        writeIfChanged(iconPath, fs.readFileSync(iconFile));
    }
    const result = writeIfChanged(desktopFile, desktopEntryContent(appImage, iconPath));
    return { status: result || "unchanged", file: desktopFile };
}

module.exports = { ensureDesktopEntry, desktopEntryContent, DESKTOP_ID };
