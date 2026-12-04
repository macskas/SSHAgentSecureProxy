const notificationActions = function (count) {
    const suffix = count > 1 ? ` ${count}` : "";
    return [
        { id: "approve", text: `Approve${suffix}` },
        { id: "approve_all", text: "Approve all" },
        { id: "deny", text: `Deny${suffix}` },
    ];
}

const runNotificationAction = function (action, clientIds, pending) {
    const open = clientIds.filter((id) => pending.isPending(id));
    switch (action) {
        case "approve":
            open.forEach((id) => pending.acceptManual(id));
            return open.length;
        case "deny":
            open.forEach((id) => pending.denyManual(id));
            return open.length;
        case "approve_all": {
            const count = pending.getRequestCount();
            pending.acceptAllManual();
            return count;
        }
        default:
            return 0;
    }
}

module.exports = { notificationActions, runNotificationAction };
