const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dbus = require('dbus-native');

const PORTAL_NAME = 'org.freedesktop.portal.Desktop';
const PORTAL_PATH = '/org/freedesktop/portal/desktop';
const SHORTCUTS_IFACE = 'org.freedesktop.portal.GlobalShortcuts';
const REQUEST_IFACE = 'org.freedesktop.portal.Request';
const SESSION_IFACE = 'org.freedesktop.portal.Session';

const haveDbusDaemon = spawnSync('sh', ['-c', 'command -v dbus-daemon']).status === 0;

const waitFor = async (predicate, ms = 5000) => {
    const deadline = Date.now() + ms;
    while (!predicate()) {
        if (Date.now() > deadline) {
            throw new Error('condition not met in time');
        }
        await new Promise((r) => setTimeout(r, 10));
    }
};

const startBus = async () => {
    const dir = fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'sshproxy-dbus-'));
    const socket = path.join(dir, 'bus');
    const config = path.join(dir, 'bus.conf');
    fs.writeFileSync(config, `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:path=${socket}</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
  </policy>
</busconfig>
`);
    const daemon = spawn('dbus-daemon', ['--nofork', `--config-file=${config}`], { stdio: 'ignore' });
    await waitFor(() => fs.existsSync(socket));
    const address = `unix:path=${socket}`;
    return {
        address,
        connect: () => dbus.sessionBus({ busAddress: address }),
        stop: async () => {
            if (daemon.exitCode === null) {
                const exited = once(daemon, 'exit');
                daemon.kill();
                await exited;
            }
            fs.rmSync(dir, { recursive: true, force: true });
        },
    };
};

const requestPathOf = (sender, token) => `${PORTAL_PATH}/request/${sender.replace(/^:/, '').replace(/\./g, '_')}/${token}`;

const startFakePortal = async (bus, { version = 2 } = {}) => {
    const conn = bus.connect();
    const portal = {
        conn,
        version,
        calls: [],
        sessions: new Map(),
        stored: [],
        bindResponse: 0,
        bindAssigns: null,
        hold: new Set(),
        held: [],
    };

    const respond = (member, requestPath, code, results) => {
        const send = () => setTimeout(() => {
            if (!portal.stopped) {
                conn.sendSignal(requestPath, REQUEST_IFACE, 'Response', 'ua{sv}', [code, results]);
            }
        }, 5);
        if (portal.hold.has(member)) {
            portal.held.push(send);
        } else {
            send();
        }
    };

    const shortcutsVariant = (list) => new dbus.Variant('a(sa{sv})', list.map(([id, props]) => [id, props]));

    const impl = {
        CreateSession(options, msg) {
            portal.calls.push(['CreateSession', options]);
            const requestPath = requestPathOf(msg.sender, options.handle_token);
            const sessionPath = `${PORTAL_PATH}/session/${msg.sender.replace(/^:/, '').replace(/\./g, '_')}/${options.session_handle_token}`;
            const session = { path: sessionPath, owner: msg.sender, closed: false };
            portal.sessions.set(sessionPath, session);
            conn.exportInterface({
                Close() {
                    portal.calls.push(['Close', sessionPath]);
                    session.closed = true;
                },
            }, sessionPath, { name: SESSION_IFACE, methods: { Close: ['', ''] } });
            respond('CreateSession', requestPath, 0, { session_handle: sessionPath });
            return requestPath;
        },
        ListShortcuts(sessionPath, options, msg) {
            portal.calls.push(['ListShortcuts', sessionPath]);
            const requestPath = requestPathOf(msg.sender, options.handle_token);
            respond('ListShortcuts', requestPath, 0, { shortcuts: shortcutsVariant(portal.stored) });
            return requestPath;
        },
        BindShortcuts(sessionPath, shortcuts, parentWindow, options, msg) {
            portal.calls.push(['BindShortcuts', sessionPath, shortcuts]);
            const requestPath = requestPathOf(msg.sender, options.handle_token);
            if (portal.bindResponse === 0) {
                const assigned = shortcuts
                    .filter(([id]) => !portal.bindAssigns || portal.bindAssigns.includes(id))
                    .map(([id, props]) => [id, { description: props.description, trigger_description: props.preferred_trigger || '' }]);
                portal.stored = assigned;
                respond('BindShortcuts', requestPath, 0, { shortcuts: shortcutsVariant(assigned) });
            } else {
                respond('BindShortcuts', requestPath, portal.bindResponse, {});
            }
            return requestPath;
        },
        version,
    };

    conn.exportInterface(impl, PORTAL_PATH, {
        name: SHORTCUTS_IFACE,
        methods: {
            CreateSession: ['a{sv}', 'o'],
            ListShortcuts: ['oa{sv}', 'o'],
            BindShortcuts: ['oa(sa{sv})sa{sv}', 'o'],
        },
        properties: { version: 'u' },
        signals: { Activated: ['osta{sv}'] },
    });
    await conn.requestName(PORTAL_NAME, 0);

    portal.count = (member) => portal.calls.filter(([m]) => m === member).length;
    portal.activate = (sessionPath, id) => conn.sendSignal(PORTAL_PATH, SHORTCUTS_IFACE, 'Activated', 'osta{sv}', [sessionPath, id, 0, {}]);
    portal.openSessions = () => [...portal.sessions.values()].filter((s) => !s.closed);
    portal.stop = () => {
        portal.stopped = true;
        return conn.close();
    };
    return portal;
};

module.exports = { haveDbusDaemon, startBus, startFakePortal, waitFor };
