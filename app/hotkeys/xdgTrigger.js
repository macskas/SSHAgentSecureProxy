const MODIFIERS = {
    control: "CTRL",
    ctrl: "CTRL",
    commandorcontrol: "CTRL",
    cmdorctrl: "CTRL",
    alt: "ALT",
    option: "ALT",
    altgr: "ALT",
    shift: "SHIFT",
    super: "LOGO",
    meta: "LOGO",
    command: "LOGO",
    cmd: "LOGO",
};

const MODIFIER_ORDER = ["CTRL", "ALT", "SHIFT", "LOGO"];

const KEYS = {
    plus: "plus",
    "+": "plus",
    space: "space",
    tab: "Tab",
    capslock: "Caps_Lock",
    numlock: "Num_Lock",
    scrolllock: "Scroll_Lock",
    backspace: "BackSpace",
    delete: "Delete",
    insert: "Insert",
    return: "Return",
    enter: "Return",
    up: "Up",
    down: "Down",
    left: "Left",
    right: "Right",
    home: "Home",
    end: "End",
    pageup: "Prior",
    pagedown: "Next",
    escape: "Escape",
    esc: "Escape",
    printscreen: "Print",
    volumeup: "XF86AudioRaiseVolume",
    volumedown: "XF86AudioLowerVolume",
    volumemute: "XF86AudioMute",
    medianexttrack: "XF86AudioNext",
    mediaprevioustrack: "XF86AudioPrev",
    mediastop: "XF86AudioStop",
    mediaplaypause: "XF86AudioPlay",
    numdec: "KP_Decimal",
    numadd: "KP_Add",
    numsub: "KP_Subtract",
    nummult: "KP_Multiply",
    numdiv: "KP_Divide",
    ",": "comma",
    ".": "period",
    "-": "minus",
    "=": "equal",
    ";": "semicolon",
    "'": "apostrophe",
    "/": "slash",
    "\\": "backslash",
    "`": "grave",
    "[": "bracketleft",
    "]": "bracketright",
};

const keyToKeysym = function (key) {
    const lower = key.toLowerCase();
    if (/^[a-z0-9]$/.test(lower)) {
        return lower;
    }
    if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lower)) {
        return lower.toUpperCase();
    }
    if (/^num[0-9]$/.test(lower)) {
        return `KP_${lower.slice(3)}`;
    }
    return KEYS[lower] || "";
}

const acceleratorToXdgTrigger = function (accelerator) {
    if (typeof accelerator !== "string" || accelerator === "") {
        return "";
    }
    const parts = accelerator.split(/\+(?!$)/);
    const key = parts.pop();
    const modifiers = new Set();
    for (const part of parts) {
        const modifier = MODIFIERS[part.toLowerCase()];
        if (!modifier) {
            return "";
        }
        modifiers.add(modifier);
    }
    const keysym = keyToKeysym(key);
    if (!keysym) {
        return "";
    }
    return [...MODIFIER_ORDER.filter((m) => modifiers.has(m)), keysym].join("+");
}

module.exports = { acceleratorToXdgTrigger };
