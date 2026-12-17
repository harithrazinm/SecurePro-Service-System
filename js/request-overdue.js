(function (root) {
    const rules = {
        pending: {ms: 3 * 86400000, reason: "Pending assignment for over 3 days"},
        assigned: {ms: 3 * 86400000, reason: "Assigned but not started for over 3 days"},
        in_progress: {ms: 7 * 86400000, reason: "In progress for over 7 days"},
        awaiting_payment: {ms: 7 * 86400000, reason: "Awaiting payment for over 7 days"}
    };
    function get(request, now = Date.now()) {
        const status = String(request?.status || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
        const rule = rules[status];
        if (!rule) return null; // Waiting parts and closed statuses have no deadline.
        const fallback = {pending: request?.created_at, assigned: request?.assigned_at,
            in_progress: request?.technician_started_at, awaiting_payment: request?.updated_at};
        const value = request?.overdue_since || fallback[status];
        if (!value) return null;
        const since = new Date(typeof value === "string" ? value.replace(" ", "T") : value);
        if (!Number.isFinite(since.getTime())) return null;
        const ageMs = Math.max(0, now - since.getTime());
        const hours = Math.floor(ageMs / 3600000);
        return {isOverdue: ageMs >= rule.ms, ageMs, reason: rule.reason,
            age: `${Math.floor(hours / 24)}d ${hours % 24}h`, status};
    }
    root.SoproOverdue = {get};
    if (typeof module !== "undefined") module.exports = {get};
})(typeof window !== "undefined" ? window : globalThis);
