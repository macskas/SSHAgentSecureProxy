const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const formatLogMessage = function (message) {
    if (message === undefined || message === null) {
        return "";
    }
    return escapeHtml(message)
        .replace(/((?:LEGACY )?OpenSSH client .*)$/, '<span class="log-ver">$1</span>')
        .replace(/\bLEGACY\b/, '<span class="log-legacy">LEGACY</span>')
        .replace(/SHA256:[A-Za-z0-9+/]{43}/g, '<span class="log-fp">$&</span>')
        .replace(/\b(?:manually|automatically) approved\b/, '<span class="log-ok">$&</span>')
        .replace(/\b(?:manually|automatically) denied\b|\boperation blocked\b/, '<span class="log-bad">$&</span>')
        .replace(/\b(?:type|username|host):/g, '<span class="log-key">$&</span>');
}

module.exports = { formatLogMessage };
