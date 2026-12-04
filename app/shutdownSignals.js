const SHUTDOWN_SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP"];

const installShutdownHandlers = function ({ cleanup, quit, proc = process }) {
    let shutting_down = false;

    const runCleanup = function (reason) {
        try {
            cleanup(reason);
        } catch (e) {
            console.error(`shutdown cleanup failed (${reason}): ${e.message}`);
        }
    }

    const onSignal = function (signal) {
        if (shutting_down) {
            return;
        }
        shutting_down = true;
        runCleanup(signal);
        quit(signal);
    }

    for (const signal of SHUTDOWN_SIGNALS) {
        proc.on(signal, onSignal);
    }
    proc.on("exit", function () {
        runCleanup("exit");
    });
}

module.exports = { installShutdownHandlers, SHUTDOWN_SIGNALS };
