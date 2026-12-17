const pool = require("../config/db");

const day = "DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)";
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
function shiftDay(value, amount) { return new Date(Date.parse(`${value}T00:00:00Z`) + amount * 86400000).toISOString().slice(0, 10); }
exports.record = async (req, res) => {
    const {id, visitorId, sessionId} = req.body || {};
    if (!uuid(id) || !uuid(visitorId) || !uuid(sessionId)) return res.sendStatus(400);
    const action = req.body?.action === "heartbeat" ? "heartbeat" : req.body?.eventType ? "event" : "view";
    try {
        if (action === "view") {
            await pool.query(`INSERT INTO visitor_activity (visit_day, browser_id) VALUES (${day}, ?)
                ON DUPLICATE KEY UPDATE views = views + 1`, [id.toLowerCase()]);
        }
        await pool.query(`INSERT INTO visitor_sessions
            (session_id, browser_id, current_page, device_category, browser_name, os_name, traffic_source, first_seen_at, last_seen_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())
            ON DUPLICATE KEY UPDATE current_page=VALUES(current_page), device_category=VALUES(device_category),
                browser_name=VALUES(browser_name), os_name=VALUES(os_name), last_seen_at=UTC_TIMESTAMP()`,
        [sessionId.toLowerCase(), visitorId.toLowerCase(), "/", "unknown", "Other", "Other", "Direct"]);
        res.sendStatus(204);
    } catch (error) {
        console.error("Visitor tracking write failed:", error.message);
        res.sendStatus(503);
    }
};

exports.summary = async (req, res) => {
    const parseDate = value => {
        if (!value) return null;
        if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const parsed = new Date(`${value}T00:00:00.000Z`);
        return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === value ? value : false;
    };
    const from = parseDate(req.query.from), to = parseDate(req.query.to);
    if (from === false || to === false || (from && to && from > to)) return res.status(400).json({message:"Provide a valid date range."});
    try {
        const [legacy] = await pool.query(`SELECT DATE_FORMAT(visit_day,'%Y-%m-%d') AS day, COUNT(*) AS visitors,
            SUM(views) AS views FROM visitor_activity WHERE visit_day BETWEEN COALESCE(?, ${day} - INTERVAL 29 DAY)
            AND COALESCE(?, ${day}) GROUP BY visit_day ORDER BY visit_day`, [from, to]);
        const start = from ? `${from} 00:00:00` : null;
        const end = to ? `${to} 00:00:00` : null;
        const rangeStart = "COALESCE(DATE_SUB(?, INTERVAL 8 HOUR), DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY))";
        const rangeEnd = "COALESCE(DATE_SUB(DATE_ADD(?, INTERVAL 1 DAY), INTERVAL 8 HOUR), UTC_TIMESTAMP() + INTERVAL 1 SECOND)";
        const [totals] = await pool.query(`SELECT COUNT(DISTINCT v.browser_id) AS uniqueVisitors,
            COUNT(DISTINCT IF(first_visit.first_seen_at >= ${rangeStart}, v.browser_id, NULL)) AS newVisitors,
            COUNT(DISTINCT IF(first_visit.first_seen_at < ${rangeStart}, v.browser_id, NULL)) AS returningVisitors,
            (SELECT COUNT(DISTINCT browser_id) FROM visitor_sessions WHERE last_seen_at >= UTC_TIMESTAMP() - INTERVAL 5 MINUTE) AS activeVisitors
            FROM visitor_sessions v JOIN (SELECT browser_id, MIN(first_seen_at) AS first_seen_at FROM visitor_sessions GROUP BY browser_id) first_visit
            ON first_visit.browser_id=v.browser_id WHERE v.first_seen_at >= ${rangeStart}
            AND v.first_seen_at < ${rangeEnd}`, [start, start, start, end]);
        const pageViews = legacy.reduce((sum, row) => sum + Number(row.views || 0), 0);
        const [enquiries] = await pool.query(`SELECT COUNT(*) AS enquiries FROM service_requests
            WHERE created_at >= ${rangeStart} AND created_at < ${rangeEnd}`, [start, end]);
        const localToday = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
        const currentStartDay = from || shiftDay(localToday, -29);
        const currentEndDay = to ? shiftDay(to, 1) : shiftDay(localToday, 1);
        const periodLength = Math.max(1, Math.round((Date.parse(`${currentEndDay}T00:00:00Z`) - Date.parse(`${currentStartDay}T00:00:00Z`)) / 86400000));
        const previousStart = `${shiftDay(currentStartDay, -periodLength)} 00:00:00`;
        const previousEnd = `${currentStartDay} 00:00:00`;
        const previousStartDay = shiftDay(currentStartDay, -periodLength);
        const [comparison] = await pool.query(`SELECT
            (SELECT COUNT(DISTINCT browser_id) FROM visitor_sessions WHERE first_seen_at >= DATE_SUB(?, INTERVAL 8 HOUR) AND first_seen_at < DATE_SUB(?, INTERVAL 8 HOUR)) AS uniqueVisitors,
            (SELECT COALESCE(SUM(views),0) FROM visitor_activity WHERE visit_day >= ? AND visit_day < ?) AS pageViews,
            (SELECT COUNT(*) FROM service_requests WHERE created_at >= DATE_SUB(?, INTERVAL 8 HOUR) AND created_at < DATE_SUB(?, INTERVAL 8 HOUR)) AS enquiries,
            (SELECT COUNT(DISTINCT IF(f.first_seen_at >= DATE_SUB(?, INTERVAL 8 HOUR), s.browser_id, NULL)) FROM visitor_sessions s
             JOIN (SELECT browser_id, MIN(first_seen_at) AS first_seen_at FROM visitor_sessions GROUP BY browser_id) f ON f.browser_id=s.browser_id
             WHERE s.first_seen_at >= DATE_SUB(?, INTERVAL 8 HOUR) AND s.first_seen_at < DATE_SUB(?, INTERVAL 8 HOUR)) AS newVisitors,
            (SELECT COUNT(DISTINCT IF(f.first_seen_at < DATE_SUB(?, INTERVAL 8 HOUR), s.browser_id, NULL)) FROM visitor_sessions s
             JOIN (SELECT browser_id, MIN(first_seen_at) AS first_seen_at FROM visitor_sessions GROUP BY browser_id) f ON f.browser_id=s.browser_id
             WHERE s.first_seen_at >= DATE_SUB(?, INTERVAL 8 HOUR) AND s.first_seen_at < DATE_SUB(?, INTERVAL 8 HOUR)) AS returningVisitors`,
        [previousStart, previousEnd, previousStartDay, currentStartDay, previousStart, previousEnd,
            previousStart, previousStart, previousEnd, previousStart, previousStart, previousEnd]);
        const data = {days: legacy, totals: {...totals[0], pageViews}, enquiries: enquiries[0].enquiries, comparison:comparison[0], generatedAt: new Date().toISOString()};
        if (req.query.format === "csv") {
            const rows = [["SOPro Visitor Intelligence Report"], ["Period", from || "Last 30 days", "through", to || "Today"], ["Generated At (UTC)", data.generatedAt], [], ["Report","Value"], ["Unique Visitors",data.totals.uniqueVisitors], ["Page Views",data.totals.pageViews], ["Currently Active",data.totals.activeVisitors], ["New Visitors",data.totals.newVisitors], ["Returning Visitors",data.totals.returningVisitors], ["Customer Enquiries",data.enquiries], [], ["Daily Traffic","Visitors","Views"], ...legacy.map(x=>[x.day,x.visitors,x.views])];
            const csv = rows.map(row=>row.map(value=>'"'+String(value ?? "").replace(/"/g,'""')+'"').join(",")).join("\r\n");
            res.set({"Cache-Control":"no-store","Content-Type":"text/csv; charset=utf-8","Content-Disposition":"attachment; filename=sopro-visitor-report.csv"}).send("\uFEFF"+csv);
            return;
        }
        if (req.query.format === "pdf") {
            const PDFDocument = require("pdfkit");
            res.set({"Cache-Control":"no-store","Content-Type":"application/pdf","Content-Disposition":"attachment; filename=sopro-visitor-report.pdf"});
            const doc = new PDFDocument({margin:42, size:"A4"}); doc.pipe(res);
            doc.fontSize(20).fillColor("#173855").text("SOPro Visitor Intelligence");
            doc.fontSize(9).fillColor("#52667c").text(`Period: ${from || "Last 30 days"} to ${to || "Today"} · Generated: ${data.generatedAt} · Malaysia time`);
            doc.moveDown().fontSize(12).fillColor("#173855").text(`Unique visitors: ${data.totals.uniqueVisitors}     Page views: ${data.totals.pageViews}     Active now: ${data.totals.activeVisitors}`);
            doc.text(`New: ${data.totals.newVisitors}     Returning: ${data.totals.returningVisitors}     Customer enquiries: ${data.enquiries}`);
            doc.moveDown().fontSize(14).text("Daily traffic"); doc.fontSize(9);
            for (const row of legacy) { if (doc.y > 740) doc.addPage(); doc.text(`${row.day} — ${row.visitors} visitors, ${row.views} views`); }
            doc.end(); return;
        }
        res.set("Cache-Control", "no-store").json(data);
    } catch (error) {
        console.error("Visitor analytics summary failed:", error.message);
        res.status(503).json({message: "Visitor analytics are temporarily unavailable."});
    }
};
