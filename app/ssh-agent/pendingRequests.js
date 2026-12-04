const strftime = require('strftime');

const UserSettings = require('../settings/usersettings');
const SSHModes = require('../ui/SSHModesLockAndBypass');
const globalEvents = require('../globalEvents');
const logger = require("../logger");
const SSHStats = require('./SSHStats');
const { displayField } = require('../ui/displayField');

const requestSummary = function (info) {
    if (!info.username) {
        return "type: non-ssh";
    }
    const host = info.host_log ? `, host: ${info.host_log}` : "";
    const version = info.ssh_version ? `, ${info.ssh_version}` : "";
    return `type: ssh (${displayField(info.pkalg)}), username: ${displayField(info.username)}${host}${version}`;
}

const bypassReason = function () {
    return SSHModes.getLockMode().manual_ssh_mode === "bypass-temp" ? "temporary bypass" : "bypass mode";
}

const pendingRequests = new (function () {
    const self = this;
    let conns = {};
    let last_request;
    let next_request_id = 0;
    let accepted_hash = {};
    let denied_hash = {};
    let acceptedHashTimeout = 15;
    let deniedHashTimeout = 5;

    let autoapprove_state = false;
    let autoapprove_settimeout = false;

    const emitChanged = function () {
        globalEvents.emit("pendingRequests.changed", Object.keys(conns).length);
    }

    const lastPendingId = function () {
        if (last_request && conns.hasOwnProperty(last_request)) {
            return last_request;
        }
        const pending_ids = Object.keys(conns);
        if (!pending_ids.length) {
            return false;
        }
        return pending_ids[pending_ids.length-1];
    }

    this.add = function (clientConnection, info) {
        const now = new Date();
        const client_id = clientConnection.getClientId();
        if (conns.hasOwnProperty(client_id)) {
            delete conns[client_id];
        }
        const request_id = ++next_request_id;
        conns[client_id] = { client: clientConnection, info: info, created_at: now, request_id: request_id };
        last_request = client_id;

        const approveAutomatically = (reason) => {
            logger.add("info", `Sign request automatically approved (${reason}). ${requestSummary(info)}`);
            SSHStats.add_decision("approved_automatically", info);
            this.accept(client_id);
            return true;
        };

        if (SSHModes.isBypass()) {
            return approveAutomatically(bypassReason());
        }

        if (autoapprove_state) {
            return approveAutomatically("auto-approve after a manual approval");
        }

        if (accepted_hash.hasOwnProperty(info.hash)) {
            return approveAutomatically(`same data approved in the last ${acceptedHashTimeout}s`);
        }

        if (denied_hash.hasOwnProperty(info.hash)) {
            logger.add("warn", `Sign request automatically denied (same data denied in the last ${deniedHashTimeout}s). ${requestSummary(info)}`);
            this.deny(client_id);
            return false;
        }

        emitChanged();
        globalEvents.emit("pendingRequests.new", client_id, info, request_id);
        return true;
    }

    this.deny = function (client_id) {
        if (conns.hasOwnProperty(client_id)) {
            const deniedHash = conns[client_id].info.hash;
            denied_hash[deniedHash] = new Date();

            setTimeout(function () {
                self.removeDeniedHash(deniedHash);
            }, deniedHashTimeout*1000).unref();

            SSHStats.add_decision("denied", conns[client_id].info);
            conns[client_id].client.continueDeny();
            delete conns[client_id];
            emitChanged();

            if (Object.keys(conns).length === 0) {
                globalEvents.emit("pendingRequests.empty");
            }
        }
        return true;
    }

    this.cancel = function (client_id) {
        if (!conns.hasOwnProperty(client_id)) {
            return false;
        }
        delete conns[client_id];
        emitChanged();

        if (Object.keys(conns).length === 0) {
            globalEvents.emit("pendingRequests.empty");
        }
        return true;
    }

    this.denyManual = function (client_id, request_id) {
        if (!this.isPending(client_id, request_id)) {
            return false;
        }
        logger.add("warn", `Sign request manually denied. ${requestSummary(conns[client_id].info)}`);
        return this.deny(client_id);
    }

    this.accept = function (client_id) {
        const self = this;
        console.log("ACCEPT");
        if (!conns.hasOwnProperty(client_id)) {
            return false;
        }
        const acceptHash = conns[client_id].info.hash;
        accepted_hash[acceptHash] = new Date();
        conns[client_id].client.continue();
        delete conns[client_id];
        emitChanged();

        setTimeout(function () {
            self.removeHash(acceptHash);
        }, acceptedHashTimeout*1000).unref();

        if (Object.keys(conns).length === 0) {
            globalEvents.emit("pendingRequests.empty");
        }
        return true;
    }

    this.acceptManual = function (client_id, request_id) {
        if (!this.isPending(client_id, request_id)) {
            return false;
        }
        logger.add("info", `Sign request manually approved. ${requestSummary(conns[client_id].info)}`);
        SSHStats.add_decision("approved_manually", conns[client_id].info);
        const AutoApprove_seconds = UserSettings.get("controls.autoapprove_seconds", 0);
        if (AutoApprove_seconds > 0) {
            globalEvents.emit("pendingRequests.autoapprove.enabled");
            autoapprove_state = true;
            if (autoapprove_settimeout) {
                clearTimeout(autoapprove_settimeout);
                autoapprove_settimeout = false;
            }
            autoapprove_settimeout = setTimeout(function () {
                autoapprove_state = false;
                autoapprove_settimeout = false;
                globalEvents.emit("pendingRequests.autoapprove.disabled");
            }, AutoApprove_seconds * 1000).unref();
        }
        return this.accept(client_id);
    }

    this.acceptLastManual = function () {
        const client_id = lastPendingId();
        if (!client_id) {
            return false;
        }
        return this.acceptManual(client_id);
    }

    this.acceptLast = function () {
        const client_id = lastPendingId();
        if (!client_id) {
            return false;
        }
        return this.accept(client_id);
    }

    this.acceptAll = function () {
        for (let client_id in conns) {
            this.accept(client_id);
        }
        return true;
    }

    this.acceptAllManual = function () {
        for (let client_id in conns) {
            this.acceptManual(client_id);
        }
        return true;
    }

    this.denyAll = function () {
        for (let client_id in conns) {
            this.deny(client_id);
        }
        return true;
    }

    this.denyAllManual = function () {
        for (let client_id in conns) {
            this.denyManual(client_id);
        }
        return true;
    }

    this.removeHash = function (hash) {
        if (accepted_hash.hasOwnProperty(hash)) {
            delete accepted_hash[hash];
            return true;
        }
        return false;
    }

    this.removeDeniedHash = function (hash) {
        if (denied_hash.hasOwnProperty(hash)) {
            delete denied_hash[hash];
            return true;
        }
        return false;
    }

    this.isPending = function (client_id, request_id) {
        if (!conns.hasOwnProperty(client_id)) {
            return false;
        }
        return request_id === undefined || request_id === null || conns[client_id].request_id === request_id;
    }

    this.getRequestCount = function () {
        return Object.keys(conns).length;
    }

    this.getPendingRequests = function () {
        let preq = [];
        for (let cid in conns) {
            preq.push({
                client_id: cid,
                request_id: conns[cid].request_id,
                info: conns[cid].info,
                created_at: strftime("%Y-%m-%d %H:%M:%S", conns[cid].created_at),
                created_at_ts: conns[cid].created_at.getTime()/1000,
            });
        }
        return preq;
    }
})();

module.exports = pendingRequests;
