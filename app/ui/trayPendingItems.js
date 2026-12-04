const MAX_LISTED = 5;

const pendingLabel = function (info, keyName, platform = process.platform) {
    const key = keyName ? ` (${keyName})` : "";
    const host = info.username && info.host_label ? `@${info.host_label}` : "";
    const label = info.username ? `${info.username}${host}${key}` : `non-ssh${key}`;
    return platform === "linux" ? label.replace(/_/g, "__") : label;
}

const trayPendingItems = function (requests, decide) {
    if (!requests.length) {
        return [];
    }
    const count = requests.length;
    const ids = requests.map((r) => r.client_id);
    const items = [
        { enabled: false, label: `pending sign-requests: ${count}` },
        { label: `approve all (${count})`, click: () => decide("approve", ids) },
        { label: `deny all (${count})`, click: () => decide("deny", ids) },
    ];
    for (const request of requests.slice(-MAX_LISTED).reverse()) {
        items.push({
            label: request.label,
            submenu: [
                { label: "approve", click: () => decide("approve", [request.client_id]) },
                { label: "deny", click: () => decide("deny", [request.client_id]) },
            ],
        });
    }
    if (count > MAX_LISTED) {
        items.push({ enabled: false, label: `+${count - MAX_LISTED} more` });
    }
    items.push({ type: "separator" });
    return items;
}

module.exports = { trayPendingItems, pendingLabel, MAX_LISTED };
