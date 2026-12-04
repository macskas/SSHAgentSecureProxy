const crypto = require("crypto");

const SESSION_BIND = "session-bind@openssh.com";

const readString = function (buf, offset) {
    if (offset + 4 > buf.length) {
        return null;
    }
    const size = buf.readUInt32BE(offset);
    const end = offset + 4 + size;
    if (end > buf.length) {
        return null;
    }
    return { value: buf.subarray(offset + 4, end), next: end };
}

const parseSessionBind = function (body) {
    const buf = Buffer.from(body);
    const name = readString(buf, 0);
    if (!name || name.value.toString() !== SESSION_BIND) {
        return null;
    }
    const hostKey = readString(buf, name.next);
    const sessionId = hostKey && readString(buf, hostKey.next);
    const signature = sessionId && readString(buf, sessionId.next);
    if (!signature || signature.next >= buf.length) {
        return null;
    }
    return {
        hostKey: Buffer.from(hostKey.value),
        sessionId: Buffer.from(sessionId.value),
        forwarding: buf[signature.next] !== 0,
    };
}

const hostKeyFingerprint = function (blob) {
    return "SHA256:" + crypto.createHash("sha256").update(blob).digest("base64").replace(/=+$/, "");
}

const hostKeyType = function (blob) {
    const type = readString(Buffer.from(blob), 0);
    return type ? type.value.toString() : "";
}

const describeKey = function (blob, lookupNames) {
    return {
        fingerprint: hostKeyFingerprint(blob),
        key_type: hostKeyType(blob),
        names: lookupNames(blob),
    };
}

const describeHost = function ({ sessionId, hostKey }, binds, lookupNames = () => []) {
    const session = sessionId ? Buffer.from(sessionId) : null;
    const target = session ? binds.find((b) => b.sessionId.equals(session)) : undefined;
    const targetKey = hostKey ? Buffer.from(hostKey) : target && target.hostKey;
    const via = binds
        .filter((b) => b.forwarding && b !== target && !(targetKey && b.hostKey.equals(targetKey)))
        .map((b) => describeKey(b.hostKey, lookupNames));
    if (!targetKey) {
        return via.length ? { fingerprint: "", key_type: "", names: [], via } : false;
    }
    return { ...describeKey(targetKey, lookupNames), via };
}

const namesOf = (h) => h.names.slice(0, 2).join(" / ");

const hostLabel = function (host) {
    if (!host || !host.names.length) {
        return "";
    }
    const via = host.via.filter((h) => h.names.length).map(namesOf);
    return namesOf(host) + (via.length ? ` via ${via.join(", ")}` : "");
}

const hostLogText = function (host) {
    if (!host) {
        return "";
    }
    const text = (h) => {
        if (!h.fingerprint) {
            return "unknown host";
        }
        return h.names.length ? `${namesOf(h)} (${h.fingerprint})` : h.fingerprint;
    };
    return [text(host), ...host.via.map(text)].join(" via ");
}

const hostDetail = function (host) {
    if (!host) {
        return "";
    }
    const line = (h) => (h.fingerprint ? `${h.names.length ? h.names.join(", ") + " " : ""}${h.key_type} ${h.fingerprint}` : "unknown host");
    return [line(host), ...host.via.map((h) => `via ${line(h)}`)].join("\n");
}

module.exports = { parseSessionBind, hostKeyFingerprint, hostKeyType, describeHost, hostLabel, hostLogText, hostDetail };
