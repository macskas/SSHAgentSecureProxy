const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sleep, freePort, waitFor, run, devtools } = require('../lib/helpers');

const REPO = path.resolve(__dirname, '../..');
const ELECTRON = path.join(REPO, 'node_modules/.bin/electron');
const args = process.argv.slice(2);
const appIndex = args.indexOf('--app');
const APP = appIndex >= 0 ? path.resolve(args[appIndex + 1]) : null;
const OUT = path.resolve(args.find((a, i) => !a.startsWith('--') && (appIndex < 0 || i !== appIndex + 1)) || 'smoke-out');
const VARIANT = APP ? `packaged app (${path.basename(APP)})` : 'source checkout';
const SETTINGS_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'SSHAuthorizationAgent');

if (process.platform !== 'darwin' || (process.env.CI !== 'true' && !process.argv.includes('--force'))) {
    console.error('macOS only, and it overwrites the app settings of this user: runs in CI, or with --force');
    process.exit(2);
}

fs.mkdirSync(OUT, { recursive: true });
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sasp-smoke-'));
const children = [];
const results = [];
const notes = [];

const check = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
};
const note = (text) => {
    notes.push(text);
    console.log(`NOTE ${text}`);
};
const screenshot = (name) => {
    const r = spawnSync('screencapture', ['-x', path.join(OUT, `${name}.png`)], { encoding: 'utf8' });
    if (r.status !== 0) {
        note(`screencapture ${name} failed: ${(r.stderr || '').trim()}`);
    }
};

(async () => {
    const key = path.join(base, 'id_laptop');
    spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'laptop', '-f', key]);
    const agentSock = path.join(base, 'agent.sock');
    const proxySock = path.join(base, 'proxy.sock');
    children.push(spawn('ssh-agent', ['-D', '-a', agentSock], { stdio: 'ignore' }));
    await waitFor(() => fs.existsSync(agentSock));
    await run('ssh-add', ['-q', key], { SSH_AUTH_SOCK: agentSock });

    fs.mkdirSync(SETTINGS_DIR, { recursive: true });
    fs.writeFileSync(path.join(SETTINGS_DIR, 'default.json'), JSON.stringify({
        'agent.listen_path': proxySock, 'agent.remote_path': agentSock, 'agent.override': 0,
        'notification.popup': 1, 'notification.popup_sound': 0, 'notification.popup_limit_count': 0,
        'controls.autoapprove_seconds': 0,
    }));

    const cdpPort = await freePort();
    const inspectPort = await freePort();
    if (APP) {
        const sign = spawnSync('codesign', ['-dv', APP.replace(/\/Contents\/MacOS\/[^/]+$/, '')], { encoding: 'utf8' });
        note(`codesign: ${(sign.stderr || '').split('\n').filter((l) => /^(Signature|TeamIdentifier|Identifier|flags)|CodeDirectory/.test(l)).join('; ') || sign.stderr.trim()}`);
    }
    const debugFlags = [`--remote-debugging-port=${cdpPort}`, `--inspect=${inspectPort}`];
    children.push(spawn(APP || ELECTRON, APP ? debugFlags : [REPO, ...debugFlags], {
        env: { ...process.env, SSH_AUTH_SOCK: agentSock },
        stdio: ['ignore', fs.openSync(path.join(OUT, 'app.log'), 'w'), fs.openSync(path.join(OUT, 'app.err'), 'w')],
    }));

    const page = await devtools(cdpPort, (t) => t.type === 'page' && t.url.includes('index.html'));
    await waitFor(() => fs.existsSync(proxySock), 30000);
    const main = await devtools(inspectPort, () => true);
    const appModule = (rel) => `process.mainModule.require(require('path').join(require('electron').app.getAppPath(), 'app', ${JSON.stringify(rel)}))`;
    const windowState = async () => JSON.parse(await main.evaluate("JSON.stringify(require('electron').BrowserWindow.getAllWindows().map(w => ({ page: w.webContents.getURL().split('/').pop(), title: w.getTitle(), visible: w.isVisible(), focused: w.isFocused() })))"));
    const windowOf = async (page) => (await windowState()).find((w) => w.page === page);
    const MAIN = "require('electron').BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('index.html'))";
    const logs = () => page.evaluate("new Promise(res => { const { ipcRenderer } = require('electron'); ipcRenderer.once('logs.response', (e, l) => res(l.map(x => x.level + ' ' + x.message))); ipcRenderer.send('logs.request'); })");

    check('app starts, proxy socket listens', true);
    let started;
    try {
        started = await waitFor(async () => { const w = await windowOf('index.html'); return w && w.visible ? w : null; }, 15000);
    } catch (e) {
        started = await windowOf('index.html');
    }
    check('main window opens', Boolean(started && started.visible), JSON.stringify(await windowState()));
    screenshot('1-started');

    await main.evaluate(`${MAIN}.hide(), true`);
    await sleep(500);
    await main.evaluate("require('electron').app.emit('activate'), true");
    await sleep(800);
    const afterActivate = await windowOf('index.html');
    check('dock click (activate) brings back a hidden window', afterActivate && afterActivate.visible, JSON.stringify(afterActivate));

    const listed = await run('ssh-add', ['-l'], { SSH_AUTH_SOCK: proxySock });
    const listOut = spawnSync('ssh-add', ['-l'], { env: { ...process.env, SSH_AUTH_SOCK: proxySock }, encoding: 'utf8' }).stdout;
    check('ssh-add -l through the proxy, key name masked', listed.code === 0 && /key-0/.test(listOut) && !/laptop/.test(listOut), listOut.trim());

    await main.evaluate(`${MAIN}.hide(), true`);
    const data = path.join(base, 'data.txt');
    fs.writeFileSync(data, 'smoke');
    const signing = run('ssh-keygen', ['-Y', 'sign', '-f', `${key}.pub`, '-n', 'smoke', data], { SSH_AUTH_SOCK: proxySock });
    await sleep(3000);
    const pendingCount = await page.evaluate("new Promise(res => { const { ipcRenderer } = require('electron'); ipcRenderer.once('pendingRequests.response', (e, r) => res(r.length)); ipcRenderer.send('pendingRequests.request'); })");
    check('a signature waits for a decision', pendingCount === 1, `pending=${pendingCount}`);
    const afterRequest = await windowOf('index.html');
    const failure = (await logs()).find((l) => l.includes('cannot show notifications'));
    if (failure) {
        note(`notification failed, as expected for an unsigned build: ${failure}`);
        check('window opens when the notification fails', afterRequest && afterRequest.visible, JSON.stringify(afterRequest));
    } else {
        note('no notification failure was reported: the popup was handed to macOS (whether it is visible needs a person or a screenshot)');
    }
    screenshot('2a-banner');
    await sleep(2000);
    const history = await main.evaluate("require('electron').Notification.getHistory().then(h => JSON.stringify(h.map(n => ({ title: n.title, body: n.body }))))").catch((e) => `error: ${e.message}`);
    note(`delivered to the Notification Center: ${history}`);
    const clickClock = [
        "ObjC.import('CoreGraphics'); ObjC.import('AppKit');",
        'const f = $.NSScreen.mainScreen.frame; const p = $.CGPointMake(f.size.width - 40, 12);',
        'for (const t of [$.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) { $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, t, p, $.kCGMouseButtonLeft)); delay(0.1); }',
    ].join('\n');
    const clock = spawnSync('osascript', ['-l', 'JavaScript', '-e', clickClock], { encoding: 'utf8' });
    if (clock.status === 0) {
        await sleep(1500);
        screenshot('2b-notification-center');
        spawnSync('osascript', ['-l', 'JavaScript', '-e', clickClock]);
    } else {
        note(`could not open the Notification Center: ${(clock.stderr || '').trim()}`);
    }
    const showDashboard = async () => {
        await main.evaluate(`${MAIN}.show(), true`);
        await page.evaluate("document.querySelector('.nav-link[data-item=\"dashboard\"]').click(), true");
        await sleep(800);
    };
    await showDashboard();
    screenshot('2-pending');
    await page.evaluate("require('electron').ipcRenderer.send('pendingRequests.accept.all'), true");
    const signed = await signing;
    check('approving lets the signature through', signed.code === 0 && fs.existsSync(`${data}.sig`), `code=${signed.code} ${signed.err.trim()}`);

    await main.evaluate(`${appModule('globalEvents')}.emit('tray.bypassPrompt'), true`);
    const prompt = await devtools(cdpPort, (t) => t.type === 'page' && t.url.includes('bypass-prompt.html'));
    let promptState;
    try {
        await waitFor(() => prompt.evaluate("Boolean(document.getElementById('seconds'))"), 15000);
        promptState = await waitFor(async () => { const w = await windowOf('bypass-prompt.html'); return w && w.visible ? w : null; }, 15000);
    } catch (e) {
        promptState = await windowOf('bypass-prompt.html');
    }
    check('custom bypass window opens', promptState && promptState.visible, JSON.stringify(promptState));
    note(`custom bypass window focused: ${promptState ? promptState.focused : 'no window'}`);
    await prompt.evaluate("document.getElementById('seconds').value = '30', true");
    screenshot('3-bypass-prompt');
    await prompt.evaluate("setTimeout(() => document.getElementById('bypass-form').requestSubmit(), 10), true");
    await sleep(1000);
    const mode = await main.evaluate(`JSON.stringify(${appModule('ui/SSHModesLockAndBypass')}.getLockMode())`);
    check('30 s bypass applied', /bypass-temp/.test(mode) && /"temp_bypass_seconds":30/.test(mode), mode);

    await main.evaluate("require('electron').nativeTheme.themeSource = 'dark', true");
    await showDashboard();
    const dark = await page.evaluate("getComputedStyle(document.body).backgroundColor");
    check('dark theme applies', dark === 'rgb(27, 30, 36)', dark);
    screenshot('4-dark');

    fs.writeFileSync(path.join(OUT, 'app-log.txt'), (await logs()).join('\n'));
    page.close();
    main.close();
})().catch((e) => {
    check('smoke test ran to the end', false, e.message);
}).finally(() => {
    const summary = [`## macOS smoke test: ${VARIANT}`, '', ...results.map((r) => `- ${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? ` — \`${r.detail.slice(0, 200)}\`` : ''}`),
        '', ...notes.map((n) => `- ℹ️ ${n}`), ''].join('\n');
    fs.writeFileSync(path.join(OUT, 'summary.md'), summary);
    if (process.env.GITHUB_STEP_SUMMARY) {
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    }
    for (const c of children) {
        try { c.kill(); } catch (e) {}
    }
    setTimeout(() => {
        fs.rmSync(base, { recursive: true, force: true });
        process.exit(results.every((r) => r.ok) ? 0 : 1);
    }, 1000);
});
