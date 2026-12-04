const crypto = require('crypto');
const lSSHBuffer = require('./lSSHBuffer');
const net = require('net');
const { sshvars, sshvars_reverse } = require('./ssh-agent-const');
const logger = require('../logger');
const pending_requests = require('./pendingRequests');
const connections = require('./connections');
const SSHModes = require('../ui/SSHModesLockAndBypass');
const SSHStats = require('./SSHStats');
const { describeHost, hostLabel, hostLogText, hostDetail } = require('./hostIdentity');
const { estimateSshVersion, sshVersionText } = require('./sshVersion');
const { createKnownHosts } = require('./knownHosts');

let knownHosts = null;
const lookupHostNames = function (hostKey) {
    if (!knownHosts) {
        knownHosts = createKnownHosts();
    }
    try {
        return knownHosts.lookup(hostKey);
    } catch (e) {
        logger.add("warn", `known_hosts lookup failed (${e.message})`);
        return [];
    }
}

const IncomingSSHAgentConnection = function (client, remote_socket_path) {
    const client_id = crypto.randomBytes(16).toString("hex");
    const className = "IncomingSSHAgentConnection";
    const SSHBufferInput = new lSSHBuffer("local");
    const SSHBufferProxyResponse = new lSSHBuffer("remote");

    let connection_count = -1;
    let proxy_client;
    let output_buffer = [];
    let last_message_type_input = 0;
    let awaiting_response = false;
    const session_binds = [];
    let pending_bind = null;

    this.getClientId = function () {
        return client_id;
    };

    const forwardToProxy = function (instance, message) {
        awaiting_response = true;
        if (!proxy_client) {
            output_buffer.push(message);
            instance.proxy();
        } else {
            proxy_client.write(message);
        }
    }

    this.proxy = function () {
        const self = this;

        proxy_client = net.createConnection(remote_socket_path);
        proxy_client.on("connect", function () {
            console.debug(`[proxy] [${remote_socket_path}] connected.`);
            self.proxyReady();
        });
        proxy_client.on("end", function () {
            console.debug(`[proxy] [${remote_socket_path}] disconnected.`);
        });
        proxy_client.on("close", function () {
            console.debug(`[proxy] [${remote_socket_path}] closed.`);
            proxy_client = null;
            if (!awaiting_response || client.destroyed) {
                return;
            }
            logger.add("warn", "remote agent closed the connection without answering");
            awaiting_response = false;
            SSHStats.add_ssh_event(sshvars.SSH_AGENT_FAILURE);
            client.write(new Uint8Array([0,0,0,1,sshvars.SSH_AGENT_FAILURE]));
            SSHBufferInput.reset();
        });
        proxy_client.on("data", function (message) {
            console.debug(`[proxy] [${remote_socket_path}] new message: `, message);
            SSHBufferProxyResponse.receive(message);
            //client.write(message);
        });
        proxy_client.on("error", function (msg) {
            SSHStats.add_ssh_event(sshvars.SSH_AGENT_FAILURE);
            console.debug(`[proxy] [${remote_socket_path}] error: `, msg.message);
            const errmsg = new Uint8Array([0,0,0,1,sshvars.SSH_AGENT_FAILURE]);
            proxy_client.destroy();
            client.write(errmsg);
            client.destroy();
        });
    }

    this.proxyReady = function () {
        while (output_buffer.length) {
            proxy_client.write(output_buffer.shift());
        }
    }

    const initProxyResponseHandlers = function () {
        SSHBufferProxyResponse.on("ready", function() {
            SSHStats.add_ssh_event(SSHBufferProxyResponse.getMessageType());
            const local_message_type = SSHBufferProxyResponse.getMessageType();
            if (last_message_type_input === sshvars.SSH2_AGENTC_ADD_IDENTITY && local_message_type === sshvars.SSH_AGENT_SUCCESS) {
                logger.add("info", "New SSH key added.");
            }
            else if (last_message_type_input === sshvars.SSH2_AGENTC_REMOVE_IDENTITY && local_message_type === sshvars.SSH_AGENT_SUCCESS) {
                logger.add("info", "SSH key removed.");
            }
            else if (last_message_type_input === sshvars.SSH2_AGENTC_REMOVE_ALL_IDENTITIES && local_message_type === sshvars.SSH_AGENT_SUCCESS) {
                logger.add("info", "ALL ssh keys removed.");
            }
            else if (last_message_type_input === sshvars.SSH_AGENTC_EXTENSION && local_message_type === sshvars.SSH_AGENT_SUCCESS && pending_bind) {
                session_binds.push(pending_bind);
            }
            pending_bind = null;

            awaiting_response = false;
            client.write(SSHBufferProxyResponse.getMessage());
            SSHBufferProxyResponse.reset();
            SSHBufferInput.reset();
        });

        SSHBufferProxyResponse.on("error", function (err) {
            if (proxy_client) {
                proxy_client.end();
            }
            SSHBufferProxyResponse.reset();
        });
    }

    this.pause = function () {
        console.debug("pause()");
        client.pause();
        //client.resume();
    }

    this.continue = function () {
        if (client.closed) {
            return false;
        }
        client.resume();
        forwardToProxy(this, SSHBufferInput.getMessage());
        console.debug("resume()");
    }

    this.continueDeny = function () {
        if (client.closed) {
            return false;
        }
        SSHBufferInput.reset();
        const errmsg = new Uint8Array([0,0,0,1,sshvars.SSH_AGENT_FAILURE]);
        SSHStats.add_ssh_event(sshvars.SSH_AGENT_FAILURE);
        client.resume();
        client.write(errmsg);
        console.warn("resumeDeny()");
    }

    this.init = function() {
        const self = this;
        connection_count = connections.add(client_id, self, client);
        console.log(`${className}::${connection_count} client.connected`);

        initProxyResponseHandlers();

        SSHBufferInput.on("timeout", function () {
            logger.add("warn", "SSHBufferInputTimeout");
            client.destroy();
        });

        SSHBufferInput.on("error", function (err) {
            logger.add("warn", `malformed message from client, closing connection: ${err.message}`);
            SSHStats.add_decision("refused");
            SSHBufferInput.reset();
            if (client.destroyed) {
                return;
            }
            SSHStats.add_ssh_event(sshvars.SSH_AGENT_FAILURE);
            client.end(Buffer.from([0, 0, 0, 1, sshvars.SSH_AGENT_FAILURE]));
        });

        SSHBufferInput.on("ready", function () {
            //proxy_client.write(SSHBufferInput.getMessage());
            last_message_type_input = SSHBufferInput.getMessageType();
            pending_bind = last_message_type_input === sshvars.SSH_AGENTC_EXTENSION ? SSHBufferInput.getExtraInfo() || null : null;
            SSHStats.add_ssh_event(SSHBufferInput.getMessageType());
            if (SSHModes.isBlocked()) {
                const message_type_string = SSHBufferInput.getMessageTypeString();
                SSHBufferInput.reset();
                const errmsg = new Uint8Array([0,0,0,1,sshvars.SSH_AGENT_FAILURE]);
                SSHStats.add_ssh_event(sshvars.SSH_AGENT_FAILURE);
                client.write(errmsg);
                SSHStats.add_decision("refused");
                logger.add("warn", `operation blocked: ${message_type_string}`);
                return false;
            }

            if (SSHBufferInput.getMessageType() === sshvars.SSH2_AGENTC_SIGN_REQUEST) {
                self.pause();
                const info = SSHBufferInput.getExtraInfo();
                info.host = describeHost({ sessionId: info.session_id, hostKey: info.host_key }, session_binds, lookupHostNames);
                info.host_label = hostLabel(info.host);
                info.host_log = hostLogText(info.host);
                info.host_detail = hostDetail(info.host);
                if (info.username) {
                    const session = info.session_id ? Buffer.from(info.session_id) : null;
                    info.ssh_version = sshVersionText(estimateSshVersion({
                        keyType: info.key_type,
                        pkalg: info.pkalg,
                        flags: info.flags,
                        hostbound: Boolean(info.host_key),
                        bound: Boolean(session && session_binds.some((b) => b.sessionId.equals(session))),
                    }));
                }
                pending_requests.add(self, info);
                return false;
                // pending_requests.add(self)
                //return false;
                //output_buffer.push(SSHBufferInput.getMessage());
            }
            forwardToProxy(self, SSHBufferInput.getMessage());
        });


        client.on("end", function () {
            console.log(`${className}::${connection_count} client.end`);
        });

        client.on("error", function (err) {
            console.log(`${className}::${connection_count} client.error(${err.message})`);
        });

        client.on("close", function () {
            console.log(`${className}::${connection_count} client.close`);
            self.disconnect();
        });

        client.on("data", function (msg) {
            console.log(`${className}::${connection_count} client.data`);
            self.data(msg);
        });

        //this.proxy();
    }

    this.disconnect = function () {
        console.log(`[server] Client disconnected.`);

        if (proxy_client) {
            proxy_client.end();
        }

        connections.del(client_id);
        pending_requests.cancel(client_id);
    }

    this.data = function (message) {
        SSHBufferInput.receive(message);
    }

    this.init();
}

IncomingSSHAgentConnection.useKnownHosts = function (instance) {
    knownHosts = instance;
}

module.exports = IncomingSSHAgentConnection;
