'use strict';
const strftime = require('strftime');
const { sshvars, sshvars_reverse, sshvars_descriptions, sshvars_stats_excluded } = require('./ssh-agent-const');
const globalEvents = require('../globalEvents');
const connections = require('./connections');

const SSHStats = new (function() {
    const self = this;
    let ssh_events = {};
    let ssh_keys = {};
    let hosts = {};
    let eventTimerPublicKeys = false;
    let eventTimerSimple = false;

    const started_at = new Date();
    let decisions = {
        approved_manually: 0,
        approved_automatically: 0,
        denied: 0,
        refused: 0
    };

    this.reset = function () {
        ssh_events = {};
        ssh_keys = {};
        hosts = {};
        decisions = { approved_manually: 0, approved_automatically: 0, denied: 0, refused: 0 };
    }

    const scheduleEventsUpdate = function () {
        if (eventTimerSimple) {
            clearTimeout(eventTimerSimple);
        }
        eventTimerSimple = setTimeout(function () {
            eventTimerSimple = false;
            globalEvents.emit("stats.events.updated");
        }, 1000);
        eventTimerSimple.unref?.();
    }

    const recordHost = function (kind, info) {
        const host = info.host;
        const key = host && host.fingerprint ? host.fingerprint : "";
        if (!hosts.hasOwnProperty(key)) {
            hosts[key] = { fingerprint: key, names: [], approved: 0, denied: 0, last_at: null };
        }
        const row = hosts[key];
        if (host && host.names.length) {
            row.names = host.names.slice(0, 2);
        }
        if (kind === "denied") {
            row.denied++;
        } else {
            row.approved++;
        }
        row.last_at = new Date();
    }

    this.add_decision = function (kind, info) {
        if (!decisions.hasOwnProperty(kind)) {
            return this;
        }
        decisions[kind]++;
        if (kind !== "refused" && info && info.username) {
            recordHost(kind, info);
            scheduleEventsUpdate();
        }
        return this;
    }

    this.getHosts = function () {
        return Object.values(hosts)
            .sort((a, b) => (b.approved + b.denied) - (a.approved + a.denied) || b.last_at - a.last_at)
            .map((row) => ({
                label: row.names.length ? row.names.join(" / ") : row.fingerprint || "unknown server",
                named: row.names.length > 0,
                hashed: !row.names.length && row.fingerprint !== "",
                unknown: row.fingerprint === "",
                fingerprint: row.fingerprint,
                approved: row.approved,
                denied: row.denied,
                last_at: strftime('%Y-%m-%d %H:%M:%S', row.last_at),
            }));
    }

    this.getSummary = function () {
        const uptime_seconds = Math.floor((new Date().getTime() - started_at.getTime())/1000);
        const days = Math.floor(uptime_seconds/86400);
        const hours = Math.floor((uptime_seconds%86400)/3600);
        const minutes = Math.floor((uptime_seconds%3600)/60);
        let uptime = `${minutes}m`;
        if (hours || days) {
            uptime = `${hours}h ${uptime}`;
        }
        if (days) {
            uptime = `${days}d ${uptime}`;
        }
        return {
            started_at: strftime('%Y-%m-%d %H:%M:%S', started_at),
            uptime: uptime,
            connections_open: connections.getCount(),
            connections_peak: connections.getPeak(),
            connections_total: connections.getTotal(),
            approved_manually: decisions.approved_manually,
            approved_automatically: decisions.approved_automatically,
            denied: decisions.denied,
            refused: decisions.refused
        };
    }

    this.add_ssh_event = function (message_type) {
        if (typeof message_type === "number") {
            message_type = message_type.toString();
        }
        if (!ssh_events.hasOwnProperty(message_type)) {
            ssh_events[message_type] = 1;
        } else {
            ssh_events[message_type]++;
        }
        scheduleEventsUpdate();
        return true;
    }

    this.update_ssh_key = function (fingerprint, key_comment, bits, key_type) {
        const now = new Date();
        if (!ssh_keys.hasOwnProperty(fingerprint)) {
            ssh_keys[fingerprint] = {
                created_at: now,
                updated_at: now,
                bits: bits,
                type: key_type || "",
                comment: key_comment
            };
        } else {
            ssh_keys[fingerprint].updated_at = now;
            if (key_type) {
                ssh_keys[fingerprint].type = key_type;
            }
        }

        if (eventTimerPublicKeys) {
            clearTimeout(eventTimerPublicKeys);
            eventTimerPublicKeys = false;
        }
        eventTimerPublicKeys = setTimeout(function () {
            globalEvents.emit("stats.keys.updated");
            eventTimerPublicKeys = false;
        }, 1000);

        return this;
    }

    this.getKeyCommentByFingerprint = function (fingerprint) {
        if (ssh_keys.hasOwnProperty(fingerprint)) {
            const selectedKey = ssh_keys[fingerprint];
            if (selectedKey.comment) {
                return selectedKey.comment;
            }
            return false;
        }
        return false;
    }

    this.getAll = function () {
        let seen = [];
        let unused = [];
        let total = 0;
        for (let ev_name in sshvars) {
            if (sshvars_stats_excluded.includes(ev_name)) {
                continue;
            }
            const ev_key_str = sshvars[ev_name].toString();
            const myCnt = (ssh_events.hasOwnProperty(ev_key_str) ? ssh_events[ev_key_str] : 0);
            let myTrClass = "";
            if (myCnt > 0) {
                if (ev_name.match(/FAIL/)) {
                    myTrClass = "text-danger";
                } else if (ev_name.match(/SIGN/)) {
                    myTrClass = "text-warning";
                }
            }
            const row = {
                message_type_name: ev_name,
                message_type_key: ev_key_str,
                description: sshvars_descriptions.hasOwnProperty(ev_name) ? sshvars_descriptions[ev_name] : "-",
                direction: ev_name.indexOf("AGENTC") === -1 ? "&larr;" : "&rarr;",
                trClass: myTrClass,
                count: myCnt
            };
            if (myCnt > 0) {
                total += myCnt;
                seen.push(row);
            } else {
                unused.push(row);
            }
        }
        return {
            seen: seen,
            unused: unused,
            total: total,
            seen_count: seen.length,
            unused_count: unused.length,
            hosts: this.getHosts(),
            summary: this.getSummary()
        };
    }

    this.getKeys = function () {
        let response = [];
        for (let fp in ssh_keys) {
            response.push({
                created_at: strftime('%Y-%m-%d %H:%M:%S', ssh_keys[fp].created_at),
                updated_at: strftime('%Y-%m-%d %H:%M:%S', ssh_keys[fp].updated_at),
                comment: ssh_keys[fp].comment,
                bits: ssh_keys[fp].bits,
                type: ssh_keys[fp].type,
                fingerprint: fp
            });
        }
        return response;
    }
})();

module.exports = SSHStats;
