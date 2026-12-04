const SSH_AGENT_RSA_SHA2_256 = 2;
const SSH_AGENT_RSA_SHA2_512 = 4;

const versionValue = (v) => v.split(".").map(Number).reduce((acc, n) => acc * 100 + n, 0);
const higher = (a, b) => (!a || versionValue(b) > versionValue(a) ? b : a);
const lower = (a, b) => (!a || versionValue(b) < versionValue(a) ? b : a);

const keyTypeMinimum = function (keyType) {
    if (keyType.startsWith("sk-")) {
        return "8.2";
    }
    if (keyType.startsWith("ssh-ed25519")) {
        return "6.5";
    }
    if (keyType.startsWith("ecdsa-sha2-")) {
        return "5.7";
    }
    if (keyType.endsWith("-cert-v01@openssh.com")) {
        return "5.6";
    }
    return null;
}

const estimateSshVersion = function ({ keyType = "", pkalg = "", flags = 0, hostbound = false, bound = false }) {
    const client = { min: null, max: null };
    const server = { min: null, max: null };
    const notes = [];
    let legacy = false;

    const keyMin = keyTypeMinimum(keyType);
    if (keyMin) {
        client.min = higher(client.min, keyMin);
    }

    const isRsaKey = keyType === "ssh-rsa" || keyType === "ssh-rsa-cert-v01@openssh.com";
    const rsaSha2 = pkalg.startsWith("rsa-sha2-") || (isRsaKey && (flags & (SSH_AGENT_RSA_SHA2_256 | SSH_AGENT_RSA_SHA2_512)) !== 0);
    if (rsaSha2) {
        client.min = higher(client.min, "7.2");
        server.min = higher(server.min, "7.2");
    }

    if (hostbound || bound) {
        client.min = higher(client.min, "8.9");
    } else {
        client.max = lower(client.max, "8.9");
    }
    if (hostbound) {
        server.min = higher(server.min, "8.9");
    }

    if (isRsaKey && !rsaSha2 && pkalg.startsWith("ssh-rsa")) {
        legacy = true;
        if (hostbound) {
            notes.push("SHA-1 ssh-rsa forced by the client config");
        } else if (bound) {
            server.max = lower(server.max, "7.2");
            notes.push("SHA-1 ssh-rsa: the server offers no rsa-sha2, the client re-enabled ssh-rsa");
        } else {
            notes.push("SHA-1 ssh-rsa: client or server older than 7.2");
        }
    }

    if (keyType.startsWith("ssh-dss") || pkalg.startsWith("ssh-dss")) {
        legacy = true;
        client.max = lower(client.max, "10.0");
        notes.push("DSA: off by default since 7.0, gone in 10.0");
    }

    return { client, server, notes, legacy, maybeOther: !hostbound && !bound };
}

const rangeText = function ({ min, max }) {
    if (min && max && versionValue(min) >= versionValue(max)) {
        return `>= ${min}`;
    }
    if (min && max) {
        return `${min}..<${max}`;
    }
    if (min) {
        return `>= ${min}`;
    }
    if (max) {
        return `< ${max}`;
    }
    return "?";
}

const sshVersionText = function (estimate) {
    const client = rangeText(estimate.client) + (estimate.maybeOther ? " or not OpenSSH" : "");
    const parts = [`client ${client}`, `server ${rangeText(estimate.server)}`, ...estimate.notes];
    return `${estimate.legacy ? "LEGACY " : ""}OpenSSH ${parts.join(", ")}`;
}

module.exports = { estimateSshVersion, sshVersionText };
