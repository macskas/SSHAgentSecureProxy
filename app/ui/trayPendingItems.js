const trayPendingItems = function (requestIds, decide) {
    if (!requestIds.length) {
        return [];
    }
    const ids = requestIds.slice();
    return [
        { enabled: false, label: `pending sign-requests: ${ids.length}` },
        { label: `approve all (${ids.length})`, click: () => decide("approve", ids) },
        { label: `deny all (${ids.length})`, click: () => decide("deny", ids) },
        { type: "separator" },
    ];
}

module.exports = { trayPendingItems };
