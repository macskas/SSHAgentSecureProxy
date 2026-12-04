const notificationActions = function (count) {
    const suffix = count > 1 ? ` ${count}` : "";
    return [
        { id: "approve", text: `Approve${suffix}` },
        { id: "approve_all", text: "Approve all" },
        { id: "deny", text: `Deny${suffix}` },
    ];
}

const runNotificationAction = function (action, refs, pending) {
    const open = refs.filter((r) => pending.isPending(r.client_id, r.request_id));
    switch (action) {
        case "approve":
            open.forEach((r) => pending.acceptManual(r.client_id, r.request_id));
            return open.length;
        case "deny":
            open.forEach((r) => pending.denyManual(r.client_id, r.request_id));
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
