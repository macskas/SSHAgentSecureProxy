const trayPendingItems = function (requests, decide) {
    if (!requests.length) {
        return [];
    }
    const ids = requests.slice();
    return [
        { enabled: false, label: `pending sign-requests: ${ids.length}` },
        { label: `approve all (${ids.length})`, click: () => decide("approve", ids) },
        { label: `deny all (${ids.length})`, click: () => decide("deny", ids) },
        { type: "separator" },
    ];
}

module.exports = { trayPendingItems };
