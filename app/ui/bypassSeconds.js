const MAX_BYPASS_SECONDS = 86400;

const parseBypassSeconds = function (value) {
    const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
    if (!/^[0-9]+$/.test(text)) {
        return { ok: false, error: "enter a whole number of seconds" };
    }
    const seconds = parseInt(text, 10);
    if (seconds < 1 || seconds > MAX_BYPASS_SECONDS) {
        return { ok: false, error: `seconds must be between 1 and ${MAX_BYPASS_SECONDS}` };
    }
    return { ok: true, seconds };
}

module.exports = { parseBypassSeconds, MAX_BYPASS_SECONDS };
