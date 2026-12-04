const [remotePath, listenPath, mode] = process.argv.slice(2);

for (const level of ['log', 'debug', 'info', 'warn']) {
    console[level] = () => {};
}

const UserSettings = require('../../app/settings/usersettings');
UserSettings.set('agent.override', 1);
UserSettings.set('agent.remote_path', remotePath);
UserSettings.set('agent.listen_path', listenPath);

const SSHAgentServer = require('../../app/ssh-agent/SSHAgentServer');
const globalEvents = require('../../app/globalEvents');
const { installShutdownHandlers } = require('../../app/shutdownSignals');

installShutdownHandlers({
    cleanup: () => SSHAgentServer.shutdown(),
    quit: () => process.exit(0),
});

const ready = () => process.stdout.write('__READY__\n');

if (mode === 'second-instance') {
    ready();
} else {
    globalEvents.on('sshagentserver.state-change', function (state) {
        if (state !== 1) {
            return;
        }
        ready();
        if (mode === 'exit') {
            setTimeout(() => process.exit(0), 100);
        }
    });
    SSHAgentServer.setListenPath(listenPath);
    SSHAgentServer.start();
}

setInterval(() => {}, 60000);
