const { mock } = require('node:test');

const uint32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
};

const sshString = (value) => {
    const data = Buffer.isBuffer(value) ? value : Buffer.from(value);
    return Buffer.concat([uint32(data.length), data]);
};

const mpint = (data) => sshString(data[0] & 0x80 ? Buffer.concat([Buffer.from([0]), data]) : data);

const frame = (type, payload = Buffer.alloc(0)) => {
    const body = Buffer.concat([Buffer.from([type]), payload]);
    return Buffer.concat([uint32(body.length), body]);
};

const ed25519Blob = (fill = 1) => Buffer.concat([sshString('ssh-ed25519'), sshString(Buffer.alloc(32, fill))]);

const rsaBlob = (modulusBytes) => {
    const modulus = Buffer.alloc(modulusBytes, 0xff);
    return Buffer.concat([sshString('ssh-rsa'), mpint(Buffer.from([1, 0, 1])), mpint(modulus)]);
};

const ecdsaBlob = (curve) => Buffer.concat([
    sshString(`ecdsa-sha2-${curve}`),
    sshString(curve),
    sshString(Buffer.alloc(65, 4)),
]);

const ed25519CertBlob = () => Buffer.concat([
    sshString('ssh-ed25519-cert-v01@openssh.com'),
    sshString(Buffer.alloc(32, 9)),
    sshString(Buffer.alloc(32, 2)),
]);

const identitiesAnswer = (keys) => frame(12, Buffer.concat([
    uint32(keys.length),
    ...keys.map(({ blob, comment }) => Buffer.concat([sshString(blob), sshString(comment)])),
]));

const userauthSignData = ({ username, service = 'ssh-connection', pkalg = 'ssh-ed25519', method = 'publickey', hostKey }) => Buffer.concat([
    sshString(Buffer.alloc(32, 7)),
    Buffer.from([50]),
    sshString(username),
    sshString(service),
    sshString(method),
    Buffer.from([1]),
    sshString(pkalg),
    sshString(ed25519Blob()),
    ...(hostKey ? [sshString(hostKey)] : []),
]);

const signRequest = (keyBlob, data, flags = 0) => frame(13, Buffer.concat([
    sshString(keyBlob),
    sshString(data),
    uint32(flags),
]));

const parseIdentitiesAnswer = (message) => {
    const buf = Buffer.from(message);
    let offset = 0;
    const length = buf.readUInt32BE(offset); offset += 4;
    const type = buf[offset]; offset += 1;
    const count = buf.readUInt32BE(offset); offset += 4;
    const keys = [];
    for (let i = 0; i < count; i++) {
        const blobLength = buf.readUInt32BE(offset); offset += 4;
        const blob = buf.subarray(offset, offset + blobLength); offset += blobLength;
        const commentLength = buf.readUInt32BE(offset); offset += 4;
        const comment = buf.subarray(offset, offset + commentLength).toString(); offset += commentLength;
        keys.push({ blob, comment });
    }
    return { length, type, count, keys, consumed: offset };
};

const silenceConsole = () => {
    for (const level of ['log', 'debug', 'info', 'warn', 'error']) {
        mock.method(console, level, () => {});
    }
};

module.exports = {
    uint32,
    sshString,
    frame,
    ed25519Blob,
    rsaBlob,
    ecdsaBlob,
    ed25519CertBlob,
    identitiesAnswer,
    userauthSignData,
    signRequest,
    parseIdentitiesAnswer,
    silenceConsole,
};
