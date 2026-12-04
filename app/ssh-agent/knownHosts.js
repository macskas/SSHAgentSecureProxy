const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_INCLUDE_DEPTH = 16;

const hasWildcard = (s) => /[*?!]/.test(s);

const expandHome = (p, home) => (p === "~" || p.startsWith("~/") ? path.join(home, p.slice(1)) : p);

const tokenize = function (line) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
        return null;
    }
    const match = trimmed.match(/^(\S+?)(?:\s*=\s*|\s+)(.*)$/);
    if (!match) {
        return null;
    }
    const args = [];
    const re = /"([^"]*)"|(\S+)/g;
    let m;
    while ((m = re.exec(match[2])) !== null) {
        args.push(m[1] !== undefined ? m[1] : m[2]);
    }
    return { keyword: match[1].toLowerCase(), args };
}

const resolveIncludes = function (pattern, home, sshDir) {
    let p = expandHome(pattern, home);
    if (!path.isAbsolute(p)) {
        p = path.join(sshDir, p);
    }
    if (!/[*?[]/.test(p)) {
        return [p];
    }
    try {
        return fs.globSync(p).sort();
    } catch (e) {
        return [];
    }
}

const parseSshConfig = function ({ file, home = os.homedir() } = {}) {
    const sshDir = path.join(home, ".ssh");
    const start = file || path.join(sshDir, "config");
    const blocks = [];
    const files = [];
    const seen = new Set();

    const parseFile = function (f, depth) {
        if (depth > MAX_INCLUDE_DEPTH || seen.has(f)) {
            return;
        }
        seen.add(f);
        let text;
        try {
            text = fs.readFileSync(f, "utf8");
        } catch (e) {
            return;
        }
        files.push(f);
        let current = null;
        for (const line of text.split(/\r?\n/)) {
            const tok = tokenize(line);
            if (!tok) {
                continue;
            }
            switch (tok.keyword) {
                case "host":
                    current = { aliases: tok.args.filter((a) => !hasWildcard(a)), hostname: "", port: "" };
                    blocks.push(current);
                    break;
                case "match":
                    current = null;
                    break;
                case "hostname":
                    if (current && !current.hostname && tok.args[0] && !tok.args[0].includes("%")) {
                        current.hostname = tok.args[0];
                    }
                    break;
                case "port":
                    if (current && !current.port && tok.args[0]) {
                        current.port = tok.args[0];
                    }
                    break;
                case "include":
                    for (const pattern of tok.args) {
                        for (const included of resolveIncludes(pattern, home, sshDir)) {
                            parseFile(included, depth + 1);
                        }
                    }
                    break;
            }
        }
    }

    parseFile(start, 0);
    return { blocks: blocks.filter((b) => b.aliases.length || b.hostname), files };
}

const candidatesFrom = function (blocks) {
    const candidates = new Map();
    for (const block of blocks) {
        const display = [...block.aliases];
        if (block.hostname && !display.includes(block.hostname)) {
            display.push(block.hostname);
        }
        for (const name of display) {
            const key = block.port && block.port !== "22" ? `[${name}]:${block.port}` : name;
            const names = candidates.get(key) || [];
            for (const d of display) {
                if (!names.includes(d)) {
                    names.push(d);
                }
            }
            candidates.set(key, names);
        }
    }
    return candidates;
}

const parseKnownHosts = function (text, index) {
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith("@")) {
            continue;
        }
        const [hosts, , key] = trimmed.split(/\s+/);
        if (!hosts || !key) {
            continue;
        }
        const list = index.get(key) || [];
        list.push(...hosts.split(","));
        index.set(key, list);
    }
}

const hashedMatches = function (pattern, candidate) {
    const [, , salt, hash] = pattern.split("|");
    if (!salt || !hash) {
        return false;
    }
    return crypto.createHmac("sha1", Buffer.from(salt, "base64")).update(candidate).digest("base64") === hash;
}

const plainName = function (pattern) {
    const bracket = pattern.match(/^\[(.+)\]:(\d+)$/);
    return bracket ? `${bracket[1]}:${bracket[2]}` : pattern;
}

const createKnownHosts = function ({ home = os.homedir(), knownHostsFiles, sshConfigFile } = {}) {
    const files = knownHostsFiles || [
        path.join(home, ".ssh", "known_hosts"),
        path.join(home, ".ssh", "known_hosts2"),
        "/etc/ssh/ssh_known_hosts",
    ];
    let stamp = null;
    let configFiles = [];
    let index = new Map();
    let candidates = new Map();
    let cache = new Map();

    const mtimes = (list) => list.map((f) => {
        try {
            return `${f}:${fs.statSync(f).mtimeMs}`;
        } catch (e) {
            return `${f}:-`;
        }
    }).join("|");

    const refresh = function () {
        const current = mtimes(files) + "#" + mtimes(configFiles);
        if (current === stamp) {
            return;
        }
        index = new Map();
        for (const f of files) {
            try {
                parseKnownHosts(fs.readFileSync(f, "utf8"), index);
            } catch (e) {
                continue;
            }
        }
        const config = parseSshConfig({ file: sshConfigFile, home });
        configFiles = config.files;
        candidates = candidatesFrom(config.blocks);
        cache = new Map();
        stamp = mtimes(files) + "#" + mtimes(configFiles);
    }

    const lookup = function (blob) {
        refresh();
        const key = Buffer.from(blob).toString("base64");
        if (cache.has(key)) {
            return cache.get(key);
        }
        const names = [];
        const add = (n) => {
            if (!names.includes(n)) {
                names.push(n);
            }
        };
        for (const pattern of index.get(key) || []) {
            if (pattern.startsWith("|1|")) {
                for (const [candidate, display] of candidates) {
                    if (hashedMatches(pattern, candidate)) {
                        display.forEach(add);
                    }
                }
            } else if (!hasWildcard(pattern)) {
                add(plainName(pattern));
            }
        }
        cache.set(key, names);
        return names;
    }

    return { lookup };
}

module.exports = { createKnownHosts, parseSshConfig };
