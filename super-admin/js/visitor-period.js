function visitorPeriod(days, period, now = Date.now()) {
    const today = new Date(now + 8 * 3600000);
    const monthly = period === "year";
    const buckets = new Map();
    const count = monthly ? 12 : period === "month" ? 30 : 7;
    for (let i = 0; i < count; i++) {
        const date = monthly
            ? new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - i, 1))
            : new Date(today.getTime() - i * 86400000);
        const key = date.toISOString().slice(0, monthly ? 7 : 10);
        buckets.set(key, {date, visitors:0, views:0});
    }
    for (const row of days) {
        const bucket = buckets.get(monthly ? row.day.slice(0,7) : row.day);
        if (bucket) {
            bucket.visitors += Number(row.visitors);
            bucket.views += Number(row.views);
        }
    }
    return [...buckets.values()];
}
if (typeof module !== "undefined") module.exports = visitorPeriod;
