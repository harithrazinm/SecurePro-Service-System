const test = require("node:test");
const assert = require("node:assert/strict");
const { get } = require("../js/request-overdue");

const now = Date.parse("2026-12-17T12:00:00Z");
const daysAgo = days => new Date(now - days * 86400000).toISOString();

test("pending and assigned become overdue after three days", () => {
    for (const status of ["pending", "assigned"]) {
        assert.equal(get({status, overdue_since: daysAgo(3)}, now).isOverdue, true);
        assert.equal(get({status, overdue_since: daysAgo(2)}, now).isOverdue, false);
    }
});

test("in progress and awaiting payment become overdue after seven days", () => {
    for (const status of ["in_progress", "awaiting_payment"]) {
        assert.equal(get({status, overdue_since: daysAgo(7)}, now).isOverdue, true);
        assert.equal(get({status, overdue_since: daysAgo(6)}, now).isOverdue, false);
    }
});

test("updated_at does not reset a status deadline", () => {
    const result = get({status:"assigned", overdue_since: daysAgo(4), updated_at:daysAgo(0)}, now);
    assert.equal(result.isOverdue, true);
    assert.match(result.reason, /not started/);
});

test("waiting parts and closed jobs have no overdue deadline", () => {
    for (const status of ["waiting_parts", "completed", "cancelled"]) {
        assert.equal(get({status, overdue_since: daysAgo(30)}, now), null);
    }
});
