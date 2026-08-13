const net = require('net');
const EventEmitter = require('events');
const lSSHBuffer = require('./lSSHBuffer');
const { sshvars, sshvars_reverse } = require('./ssh-agent-const');

const SSHKeylisterClient = function(socket_path, operationTimeout) {
    const self = this;
    const myEventEmitter = new EventEmitter();
    const SSHBuffer = new lSSHBuffer("SSHKeylisterClient");
    let tTimeout;
    const opTimeout = typeof operationTimeout === "number" ? operationTimeout : 3;
    let success = false;
    let conn;

    const emitError = function (err) {
        if (myEventEmitter.listenerCount("error") === 0) {
            console.warn(`SSHKeylisterClient error without an error listener (${socket_path}): ${err.message}`);
            return;
        }
        myEventEmitter.emit("error", err);
    }

    const clearTimeoutTimer = function () {
        if (tTimeout) {
            clearTimeout(tTimeout);
            tTimeout = null;
        }
    }

    function checkTimeout() {
        tTimeout = null;
        if (!success) {
            emitError(new Error(`no answer from ${socket_path} within ${opTimeout}s`));
            if (!conn.destroyed) {
                conn.destroy();
            }
        }
    }

    function runTimeoutTimer() {
        if (tTimeout) {
            clearTimeout(tTimeout);
            tTimeout = null;
        }
        tTimeout = setTimeout(function () {
            checkTimeout();
        }, opTimeout*1000);
    }

    this.isSuccess = function () {
        return success;
    }

    this.on = function (event, cb) {
        myEventEmitter.on(event, cb);
        return this;
    }

    this.test = function() {
        runTimeoutTimer();
        conn = net.createConnection(socket_path);
        conn.on("connect", function () {
            SSHBuffer.on("ready", function () {
                const extra_info = SSHBuffer.getExtraInfo()
                clearTimeoutTimer();
                if (typeof extra_info === 'object') {
                    success = true;
                    myEventEmitter.emit("success", extra_info);
                } else {
                    emitError(new Error(`${socket_path} refused to list identities (${SSHBuffer.getMessageTypeString()})`));
                }
                SSHBuffer.reset();
                conn.end();
            });

            SSHBuffer.on("error", function (err) {
                clearTimeoutTimer();
                SSHBuffer.reset();
                conn.end();
                emitError(err);
            });

            conn.write(new Uint8Array([0, 0, 0, 1, sshvars.SSH2_AGENTC_REQUEST_IDENTITIES]));
        });

        conn.on("end", function () {

        });
        conn.on("close", function () {
            console.log(`SSHConnectionTester socket closed (${socket_path})`);
            SSHBuffer.reset();
        });
        conn.on("data", function (message) {
            SSHBuffer.receive(message);
        });

        conn.on("error", function (err) {
            clearTimeoutTimer();
            console.warn(`SSHConnectionTester error from ${socket_path}: ${err.message}`);
            emitError(err);
        });
    }
}

module.exports = SSHKeylisterClient;