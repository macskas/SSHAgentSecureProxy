'use strict';

const local_sshvars = {
    SSH_AGENTC_REQUEST_RSA_IDENTITIES: 1,
    SSH_AGENT_RSA_IDENTITIES_ANSWER: 2,
    SSH_AGENTC_RSA_CHALLENGE: 3,
    SSH_AGENT_RSA_RESPONSE: 4,
    SSH_AGENT_FAILURE: 5,
    SSH_AGENT_SUCCESS: 6,
    SSH_AGENTC_ADD_RSA_IDENTITY: 7,
    SSH_AGENTC_REMOVE_RSA_IDENTITY: 8,
    SSH_AGENTC_REMOVE_ALL_RSA_IDENTITIES: 9,
    SSH2_AGENTC_REQUEST_IDENTITIES: 11,
    SSH2_AGENT_IDENTITIES_ANSWER: 12,
    SSH2_AGENTC_SIGN_REQUEST: 13,
    SSH2_AGENT_SIGN_RESPONSE: 14,
    SSH2_AGENTC_ADD_IDENTITY: 17,
    SSH2_AGENTC_REMOVE_IDENTITY: 18,
    SSH2_AGENTC_REMOVE_ALL_IDENTITIES: 19,
    SSH_AGENTC_ADD_SMARTCARD_KEY: 20,
    SSH_AGENTC_REMOVE_SMARTCARD_KEY: 21,
    SSH_AGENTC_LOCK: 22,
    SSH_AGENTC_UNLOCK: 23,
    SSH_AGENTC_ADD_RSA_ID_CONSTRAINED: 24,
    SSH2_AGENTC_ADD_ID_CONSTRAINED: 25,
    SSH_AGENTC_ADD_SMARTCARD_KEY_CONSTRAINED: 26,
    SSH_AGENTC_EXTENSION: 27,
    SSH_AGENT_EXTENSION_FAILURE: 28,
    SSH2_AGENT_FAILURE: 30,
    SSH2_MSG_USERAUTH_REQUEST: 50,
    SSH_COM_AGENT2_FAILURE: 102
};

const local_sshvars_descriptions = {
    SSH_AGENTC_REQUEST_RSA_IDENTITIES: "ssh1 client asks for the RSA1 key list",
    SSH_AGENT_RSA_IDENTITIES_ANSWER: "ssh1 agent returns the RSA1 key list",
    SSH_AGENTC_RSA_CHALLENGE: "ssh1 client sends an RSA challenge to decrypt",
    SSH_AGENT_RSA_RESPONSE: "ssh1 agent answers the RSA challenge",
    SSH_AGENT_FAILURE: "request refused or failed",
    SSH_AGENT_SUCCESS: "request accepted",
    SSH_AGENTC_ADD_RSA_IDENTITY: "ssh1 client adds an RSA1 key",
    SSH_AGENTC_REMOVE_RSA_IDENTITY: "ssh1 client removes one RSA1 key",
    SSH_AGENTC_REMOVE_ALL_RSA_IDENTITIES: "ssh1 client removes every RSA1 key",
    SSH2_AGENTC_REQUEST_IDENTITIES: "client asks for the key list (ssh-add -l)",
    SSH2_AGENT_IDENTITIES_ANSWER: "agent returns the key list",
    SSH2_AGENTC_SIGN_REQUEST: "client asks the agent to sign a challenge",
    SSH2_AGENT_SIGN_RESPONSE: "agent returns the signature",
    SSH2_AGENTC_ADD_IDENTITY: "client adds a private key (ssh-add)",
    SSH2_AGENTC_REMOVE_IDENTITY: "client removes one key (ssh-add -d)",
    SSH2_AGENTC_REMOVE_ALL_IDENTITIES: "client removes every key (ssh-add -D)",
    SSH_AGENTC_ADD_SMARTCARD_KEY: "client adds keys from a smartcard (ssh-add -s)",
    SSH_AGENTC_REMOVE_SMARTCARD_KEY: "client removes smartcard keys (ssh-add -e)",
    SSH_AGENTC_LOCK: "client locks the agent with a passphrase (ssh-add -x)",
    SSH_AGENTC_UNLOCK: "client unlocks the agent (ssh-add -X)",
    SSH_AGENTC_ADD_RSA_ID_CONSTRAINED: "ssh1 client adds an RSA1 key with constraints",
    SSH2_AGENTC_ADD_ID_CONSTRAINED: "client adds a key with constraints, e.g. a lifetime (ssh-add -t)",
    SSH_AGENTC_ADD_SMARTCARD_KEY_CONSTRAINED: "client adds smartcard keys with constraints",
    SSH_AGENTC_EXTENSION: "client sends an extension request, e.g. session-bind@openssh.com with the server host key",
    SSH_AGENT_EXTENSION_FAILURE: "agent knows the extension but it failed",
    SSH2_AGENT_FAILURE: "agent reports a protocol level failure",
    SSH2_MSG_USERAUTH_REQUEST: "userauth request inside the data to be signed, not an agent message",
    SSH_COM_AGENT2_FAILURE: "ssh.com agent reports a failure"
};

const local_sshvars_stats_excluded = [
    "SSH2_MSG_USERAUTH_REQUEST"
];

const local_sshvars_reverse = Object.fromEntries(Object.entries(local_sshvars).map(a => a.reverse()));

module.exports = {
    sshvars: local_sshvars,
    sshvars_reverse: local_sshvars_reverse,
    sshvars_descriptions: local_sshvars_descriptions,
    sshvars_stats_excluded: local_sshvars_stats_excluded
};
