const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const MODE = process.argv[2];
const OUT = path.resolve(process.argv[3] || '.');
const SUFFIX = process.env.SHOT_SUFFIX || '';
const REPO = path.resolve(__dirname, '../..');
const ELECTRON = path.join(REPO, 'node_modules/.bin/electron');
const W = MODE === 'pages' ? 1395 : 1100;
const H = MODE === 'pages' ? 951 : 720;
const user = os.userInfo().username;
const children = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!['pages', 'desktop'].includes(MODE)) {
    console.error('usage: scene.js pages|desktop <outdir>');
    process.exit(2);
}

const base = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'sasp-shots-'));
const home = path.join(base, 'home');

const freePort = () => new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
        const { port } = s.address();
        s.close(() => resolve(port));
    });
});

const waitFor = async (fn, ms = 15000) => {
    const end = Date.now() + ms;
    for (;;) {
        const v = await fn();
        if (v) return v;
        if (Date.now() > end) throw new Error('timeout');
        await sleep(100);
    }
};

const portOpen = (port) => new Promise((resolve) => {
    const s = net.createConnection(port, '127.0.0.1');
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
});

const run = (cmd, args, env = {}) => new Promise((resolve) => {
    const c = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code, err }));
});

const startSshd = async (name, type) => {
    const key = path.join(base, `host_${name}`);
    spawnSync('ssh-keygen', ['-q', '-t', type, '-N', '', '-f', key]);
    const port = await freePort();
    const conf = path.join(base, `sshd_${name}.conf`);
    fs.writeFileSync(conf, [`Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${key}`, `PidFile ${base}/${name}.pid`,
        `AuthorizedKeysFile ${base}/authorized_keys`, 'UsePAM no', 'StrictModes no', 'PasswordAuthentication no',
        'KbdInteractiveAuthentication no', 'AllowAgentForwarding yes', 'LogLevel ERROR', ''].join('\n'));
    children.push(spawn('/usr/sbin/sshd', ['-D', '-e', '-f', conf], { stdio: 'ignore' }));
    await waitFor(() => portOpen(port));
    return port;
};

const devtools = async (port, filter) => {
    const target = await waitFor(async () => {
        try {
            const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
            return list.find(filter);
        } catch (e) {
            return null;
        }
    }, 30000);
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    let id = 0;
    const waiting = new Map();
    ws.addEventListener('message', (m) => {
        const msg = JSON.parse(m.data);
        if (waiting.has(msg.id)) {
            waiting.get(msg.id)(msg);
            waiting.delete(msg.id);
        }
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const n = ++id;
        const timer = setTimeout(() => {
            waiting.delete(n);
            reject(new Error(`DevTools ${method} got no answer in 15s`));
        }, 15000);
        waiting.set(n, (msg) => {
            clearTimeout(timer);
            resolve(msg);
        });
        ws.send(JSON.stringify({ id: n, method, params }));
    });
    const evaluate = async (expression) => {
        const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true });
        if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
        return r.result.result.value;
    };
    return { send, evaluate, close: () => ws.close() };
};

const startWorld = async () => {
    fs.mkdirSync(path.join(home, '.ssh'), { recursive: true });
    const laptopKey = path.join(base, 'id_laptop');
    const workKey = path.join(base, 'id_work');
    spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'laptop', '-f', laptopKey]);
    spawnSync('ssh-keygen', ['-q', '-t', 'rsa', '-b', '3072', '-N', '', '-C', 'work-yubikey', '-f', workKey]);
    fs.copyFileSync(`${laptopKey}.pub`, path.join(base, 'authorized_keys'));

    const web = await startSshd('web', 'ed25519');
    const db = await startSshd('db', 'ecdsa');
    const other = await startSshd('other', 'ed25519');

    const sshConfig = path.join(home, '.ssh', 'config');
    fs.writeFileSync(sshConfig, ['Host web01', '    HostName 127.0.0.1', `    Port ${web}`,
        'Host db01', '    HostName 127.0.0.1', `    Port ${db}`,
        'Host *', `    User ${user}`, `    UserKnownHostsFile ${home}/.ssh/known_hosts`, '    GlobalKnownHostsFile /dev/null',
        '    StrictHostKeyChecking accept-new', '    HashKnownHosts yes', '    BatchMode yes', '    IdentityFile none', ''].join('\n'));

    const agentSock = path.join(base, 'agent.sock');
    const proxySock = path.join(base, 'proxy.sock');
    children.push(spawn('ssh-agent', ['-D', '-a', agentSock], { stdio: 'ignore' }));
    await waitFor(() => fs.existsSync(agentSock));
    await run('ssh-add', ['-q', laptopKey, workKey], { SSH_AUTH_SOCK: agentSock });

    const config = path.join(base, 'config');
    fs.mkdirSync(path.join(config, 'SSHAuthorizationAgent'), { recursive: true });
    fs.writeFileSync(path.join(config, 'SSHAuthorizationAgent', 'default.json'), JSON.stringify({
        'agent.listen_path': proxySock, 'agent.remote_path': agentSock, 'agent.override': 0,
        'notification.popup': MODE === 'desktop' ? 1 : 0, 'notification.popup_sound': 0, 'desktop.create_entry': 0,
        'controls.autoapprove_seconds': 0, 'notification.popup_limit_count': 0, 'window.width': W, 'window.height': H,
    }));

    const cdpPort = await freePort();
    const inspectPort = await freePort();
    const args = [REPO, '--no-sandbox', `--remote-debugging-port=${cdpPort}`, `--inspect=${inspectPort}`];
    let env = { ...process.env, HOME: home, XDG_CONFIG_HOME: config, SSH_AUTH_SOCK: agentSock };
    if (MODE === 'desktop') {
        args.push('--ozone-platform=wayland', '--class=ssh-agent-secure-ui');
        env.CHROME_DESKTOP = 'ssh-agent-secure-ui.desktop';
    } else {
        env = { ...env, XDG_DATA_HOME: path.join(base, 'data'), DBUS_SESSION_BUS_ADDRESS: 'disabled:' };
    }
    children.push(spawn(ELECTRON, args, {
        env,
        stdio: ['ignore', fs.openSync(path.join(OUT, `app-${MODE}${SUFFIX}.log`), 'w'), fs.openSync(path.join(OUT, `app-${MODE}${SUFFIX}.err`), 'w')],
    }));

    const page = await devtools(cdpPort, (t) => t.type === 'page' && t.url.includes('index.html'));
    await waitFor(() => fs.existsSync(proxySock), 30000);
    const main = await devtools(inspectPort, () => true);

    await page.evaluate(`(() => {
        const { ipcRenderer } = require('electron');
        window.__decide = 'accept';
        ipcRenderer.on('pendingRequests.response', (e, reqs) => {
            if (window.__decide === 'hold') return;
            for (const r of reqs) ipcRenderer.send('pendingRequests.' + window.__decide, r.client_id);
        });
        setInterval(() => ipcRenderer.send('pendingRequests.request'), 150);
        return true;
    })()`);

    const decide = (how) => page.evaluate(`window.__decide = ${JSON.stringify(how)}`);
    const ssh = (...args) => run('ssh', ['-F', sshConfig, ...args], { SSH_AUTH_SOCK: proxySock });

    const history = [
        ['accept', 'web01', 'true'], ['accept', 'web01', 'true'], ['accept', 'db01', 'true'],
        ['deny', 'db01', 'true'], ['accept', '-A', 'web01', `ssh -F ${sshConfig} db01 true`],
        ['accept', '-p', String(other), '127.0.0.1', 'true'], ['deny', '-p', String(other), '127.0.0.1', 'true'],
        ['accept', 'web01', 'true'], ['accept', '-o', 'PubkeyAuthentication=unbound', 'db01', 'true'],
    ];
    for (const [how, ...args] of history) {
        await decide(how);
        const r = await ssh(...args);
        console.log(how, args.join(' '), '->', r.code);
    }

    const holdTwo = async () => {
        await decide('hold');
        const held = [ssh('web01', 'true'), ssh('db01', 'true')];
        await sleep(2000);
        return async () => {
            await decide('accept');
            await Promise.all(held);
        };
    };

    return { page, main, proxySock, holdTwo, cdpPort };
};

const blurPrivatePaths = (page) => page.evaluate(`(() => {
    const prefix = ${JSON.stringify(base)};
    const escaped = prefix.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
    const re = new RegExp(escaped + '[^\\\\s"\\'(),]*', 'g');
    const root = document.getElementById('main-wrapper');
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walk.nextNode()) nodes.push(walk.currentNode);
    let n = 0;
    for (const node of nodes) {
        if (!node.nodeValue.includes(prefix)) continue;
        const span = document.createElement('span');
        span.innerHTML = node.nodeValue.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
            .replace(re, (m) => { n++; return '<span style="filter: blur(4px)">' + m + '</span>'; });
        node.replaceWith(span);
    }
    for (const input of root.querySelectorAll('input')) {
        if (input.value.includes(prefix)) { input.style.filter = 'blur(4px)'; n++; }
    }
    return n;
})()`);

const pagesScene = async ({ page, holdTwo }) => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    const shoot = async (file) => {
        const shot = await page.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(OUT, file), Buffer.from(shot.result.data, 'base64'));
        console.log('saved', file);
    };
    const open = async (item) => {
        await page.evaluate(`$('a[data-item=${item}]').click(), true`);
        await sleep(1500);
        await blurPrivatePaths(page);
    };
    const theme = async () => {
        await page.evaluate(`$('.btn-theme').click(), true`);
        await sleep(700);
        return page.evaluate(`$('.btn-theme').text()`);
    };

    const release = await holdTwo();
    await open('dashboard');
    await shoot('menu-dashboard.png');
    console.log(await theme(), '/', await theme());
    await open('dashboard');
    await shoot('menu-dashboard-dark.png');
    await release();

    const rest = ['stats', 'logs', 'settings', 'about'];
    for (const item of rest) {
        await open(item);
        await shoot(`menu-${item}-dark.png`);
    }
    console.log(await theme());
    for (const item of rest) {
        await open(item);
        await shoot(`menu-${item}.png`);
    }
};

const desktopScene = async ({ main, proxySock, holdTwo, cdpPort }) => {
    const gdbus = (...args) => spawnSync('gdbus', ['call', '--session', ...args], { encoding: 'utf8' }).stdout.trim();
    const shell = (js) => gdbus('-d', 'org.gnome.Shell', '-o', '/org/gnome/Shell', '-m', 'org.gnome.Shell.Eval', js);
    const screenshot = (method, ...args) => console.log(method, gdbus('-d', 'org.gnome.Shell.Screenshot', '-o', '/org/gnome/Shell/Screenshot',
        '-m', `org.gnome.Shell.Screenshot.${method}`, ...args));
    const full = (name) => screenshot('Screenshot', 'false', 'false', path.join(OUT, `${name}${SUFFIX}.png`));

    shell('Main.overview.hide()');
    await main.evaluate("require('electron').BrowserWindow.getAllWindows()[0].show(), true");
    await sleep(1500);
    console.log('windows', shell('global.get_window_actors().map(a => a.meta_window.title + "|" + a.meta_window.get_wm_class()).join(";")'));

    const release = await holdTwo();
    console.log('expand', shell('const b = Main.messageTray._banner; b ? (b.expand(false), "expanded " + Main.messageTray._bannerBin.get_children().length) : "no banner " + Main.messageTray.getSources().flatMap(s => s.notifications).length'));
    await sleep(800);
    full('gnome-notification');

    const key = shell('Object.keys(Main.panel.statusArea).find(k => k.startsWith("appindicator")) || ""')
        .replace(/^\(true, '(.*)'\)$/, '$1');
    if (JSON.parse(key || '""')) {
        const menu = `Main.panel.statusArea[${key}].menu`;
        const menuArea = (name) => {
            const box = shell(`const [x, y] = ${menu}.actor.get_transformed_position(); const [w, h] = ${menu}.actor.get_transformed_size(); [x, y, w, h].map(Math.round).join(",")`)
                .replace(/^\(true, '"?([0-9,]+)"?'\)$/, '$1').split(',').map(Number);
            const left = Math.max(0, box[0] - 40);
            screenshot('ScreenshotArea', String(left), '0', String(1600 - left), String(box[1] + box[3] + 12), 'false', path.join(OUT, `${name}${SUFFIX}.png`));
        };
        shell(`${menu}.open()`);
        await sleep(1200);
        full('gnome-tray');
        menuArea('tray-menu-open');
        const custom = `${menu}._getMenuItems().find(i => i.label && i.label.text.startsWith("tmp: bypass (custom"))`;
        shell(`${custom}._dbusItem.handleEvent("clicked", imports.gi.GLib.Variant.new("i", 0), global.get_current_time())`);
        shell(`${menu}.close()`);
        const prompt = await devtools(cdpPort, (t) => t.type === 'page' && t.url.includes('bypass-prompt.html'));
        await sleep(800);
        await prompt.evaluate("document.getElementById('seconds').value = '3600', true");
        screenshot('ScreenshotWindow', 'true', 'false', 'false', path.join(OUT, `bypass-prompt${SUFFIX}.png`));
        await prompt.evaluate("setTimeout(() => require('electron').ipcRenderer.send('bypass-prompt.cancel'), 10), true");
        prompt.close();
        await sleep(500);
    }

    shell('Main.messageTray.getSources().forEach(s => s.destroy())');
    const term = spawn('alacritty', ['--title', 'user@laptop: ~', '-o', 'window.dimensions.columns=96', '-o', 'window.dimensions.lines=12',
        '-o', 'font.size=12', '-o', 'ipc_socket=false', '-e', 'bash', '--norc', '-c',
        'export PS1="user@laptop:~$ "; echo -n "$PS1"; echo "ssh-add -l"; ssh-add -l; exec bash --norc -i'],
        { env: { ...process.env, SSH_AUTH_SOCK: proxySock }, stdio: 'ignore' });
    children.push(term);
    await sleep(4000);
    screenshot('ScreenshotWindow', 'true', 'false', 'false', path.join(OUT, `gnome-terminal${SUFFIX}.png`));

    await release();
};

(async () => {
    const world = await startWorld();
    if (MODE === 'pages') {
        await pagesScene(world);
    } else {
        await desktopScene(world);
    }
    world.page.close();
    world.main.close();
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
}).finally(() => {
    for (const c of children) {
        try { c.kill(); } catch (e) {}
    }
    setTimeout(() => {
        fs.rmSync(base, { recursive: true, force: true });
        process.exit();
    }, 1000);
});
