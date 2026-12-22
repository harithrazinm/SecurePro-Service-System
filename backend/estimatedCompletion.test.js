const test = require("node:test");
const assert = require("node:assert/strict");
const {
    normalizeEstimatedDuration,
    calculateEstimatedCompletionDate
} = require("./services/estimatedCompletion");

test("calculates day and week estimates from the scheduled date", () => {
    assert.equal(calculateEstimatedCompletionDate("2026-12-22", 2, "day"), "2026-12-24");
    assert.equal(calculateEstimatedCompletionDate("2026-12-22", 1, "week"), "2026-12-29");
});

test("adds calendar months and clamps to the last day of shorter months", () => {
    assert.equal(calculateEstimatedCompletionDate("2026-01-31", 1, "month"), "2026-02-28");
    assert.equal(calculateEstimatedCompletionDate("2026-12-22", 1, "month"), "2027-01-22");
});

test("validates estimated duration values and units", () => {
    assert.deepEqual(normalizeEstimatedDuration("2", "day"), { value: 2, unit: "day" });
    assert.throws(() => normalizeEstimatedDuration(0, "day"), /valid estimated duration/);
    assert.throws(() => normalizeEstimatedDuration(1, "year"), /valid estimated duration/);
    assert.equal(normalizeEstimatedDuration(null, null), null);
    assert.equal(calculateEstimatedCompletionDate("2026-02-31", 2, "day"), null);
});
