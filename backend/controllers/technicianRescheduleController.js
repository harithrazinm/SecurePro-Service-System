const crypto = require("crypto");
const pool = require("../config/db");
const { calculateEstimatedCompletionDate } = require("../services/estimatedCompletion");

const uuid = () => crypto.randomUUID();
const RESCHEDULABLE_STATUSES = new Set(["assigned", "in_progress", "waiting_parts"]);

function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
    const [year, month, day] = String(value).split("-").map(Number);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function validTime(value) {
    return value == null || value === "" || /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(String(value));
}

async function createTechnicianRescheduleRequest(req, res) {
    const requestedDate = String(req.body?.requested_date || "").trim();
    const requestedTime = String(req.body?.requested_time || "").trim() || null;
    const reason = String(req.body?.reason || "").trim();

    if (!validDate(requestedDate)) {
        return res.status(400).json({ success: false, message: "Choose a valid requested date." });
    }
    const todayInMalaysia = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(new Date());
    if (requestedDate < todayInMalaysia) {
        return res.status(400).json({ success: false, message: "The requested date cannot be in the past." });
    }
    if (!validTime(requestedTime)) {
        return res.status(400).json({ success: false, message: "Choose a valid requested time." });
    }
    if (!reason || reason.length > 1000) {
        return res.status(400).json({ success: false, message: "Enter a reason of up to 1,000 characters." });
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [requests] = await connection.query(
            `SELECT id, status, technician_id FROM service_requests WHERE id = ? FOR UPDATE`,
            [req.params.id]
        );
        if (!requests.length || String(requests[0].technician_id) !== String(req.user.id)) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: "Assigned job not found." });
        }
        if (!RESCHEDULABLE_STATUSES.has(String(requests[0].status).toLowerCase())) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "Only assigned or active jobs can request a schedule change." });
        }

        const [pending] = await connection.query(
            `SELECT id FROM technician_reschedule_requests WHERE BINARY request_id = BINARY ? AND review_status = 'pending' LIMIT 1`,
            [req.params.id]
        );
        if (pending.length) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "A reschedule request is already awaiting admin review." });
        }

        const id = uuid();
        await connection.query(
            `INSERT INTO technician_reschedule_requests (id, request_id, technician_id, requested_date, requested_time, reason) VALUES (?, ?, ?, ?, ?, ?)`,
            [id, req.params.id, req.user.id, requestedDate, requestedTime, reason]
        );
        await connection.commit();
        return res.status(201).json({ success: true, message: "Reschedule request sent to Admin for review.", data: { id, review_status: "pending" } });
    } catch (error) {
        await connection.rollback();
        console.error("Create technician reschedule request error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to submit the reschedule request." });
    } finally {
        connection.release();
    }
}

async function getTechnicianRescheduleRequests(req, res) {
    try {
        const [rows] = await pool.query(
            `SELECT id, DATE_FORMAT(requested_date, '%Y-%m-%d') AS requested_date,
                    TIME_FORMAT(requested_time, '%H:%i') AS requested_time, reason,
                    review_status, review_remarks,
                    DATE_FORMAT(reviewed_at, '%Y-%m-%d %H:%i:%s') AS reviewed_at,
                    DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
             FROM technician_reschedule_requests
             WHERE BINARY request_id = BINARY ? AND BINARY technician_id = BINARY ?
             ORDER BY created_at DESC`,
            [req.params.id, req.user.id]
        );
        return res.json({ success: true, data: rows });
    } catch (error) {
        console.error("Get technician reschedule requests error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to load reschedule request status." });
    }
}

async function getAdminRescheduleRequests(req, res) {
    try {
        const [rows] = await pool.query(
            `SELECT rr.id, rr.request_id, rr.technician_id, rr.reason, rr.review_status,
                    DATE_FORMAT(rr.requested_date, '%Y-%m-%d') AS requested_date,
                    TIME_FORMAT(rr.requested_time, '%H:%i') AS requested_time,
                    DATE_FORMAT(rr.created_at, '%Y-%m-%d %H:%i:%s') AS requested_at,
                    DATE_FORMAT(sr.scheduled_date, '%Y-%m-%d') AS current_scheduled_date,
                    TIME_FORMAT(sr.scheduled_time, '%H:%i') AS current_scheduled_time,
                    DATE_FORMAT(sr.estimated_completion_date, '%Y-%m-%d') AS estimated_completion_date,
                    sr.request_code, sr.customer_name, sr.status AS request_status,
                    t.name AS technician_name, s.name_en AS service_name
             FROM technician_reschedule_requests rr
             INNER JOIN service_requests sr ON BINARY sr.id = BINARY rr.request_id
             INNER JOIN users t ON BINARY t.id = BINARY rr.technician_id
             LEFT JOIN services s ON BINARY s.id = BINARY sr.service_id
             WHERE rr.review_status = 'pending'
             ORDER BY rr.created_at ASC`
        );
        return res.json({ success: true, data: rows });
    } catch (error) {
        console.error("Get admin reschedule requests error:", error.code || "database error", error.sqlMessage || error.message);
        const missingMigration = ["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes(error.code);
        return res.status(missingMigration ? 503 : 500).json({
            success: false,
            message: missingMigration
                ? "Reschedule database setup is incomplete. Apply the technician reschedule table migration and estimated completion columns, then restart the API."
                : "Unable to load technician reschedule requests."
        });
    }
}

async function reviewTechnicianRescheduleRequest(req, res) {
    const decision = String(req.body?.decision || "").trim().toLowerCase();
    const remarks = String(req.body?.remarks || "").trim();
    if (!["approve", "reject"].includes(decision)) {
        return res.status(400).json({ success: false, message: "Choose approve or reject." });
    }
    if (remarks.length > 2000) {
        return res.status(400).json({ success: false, message: "Review remarks must not exceed 2,000 characters." });
    }
    if (decision === "reject" && !remarks) {
        return res.status(400).json({ success: false, message: "Add a short reason before rejecting the technician's request." });
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.query(
            `SELECT rr.id, rr.request_id, rr.technician_id, rr.requested_date, rr.requested_time, rr.reason,
                    rr.review_status, sr.status AS request_status, sr.technician_id AS current_technician_id,
                    DATE_FORMAT(sr.scheduled_date, '%Y-%m-%d') AS current_scheduled_date,
                    TIME_FORMAT(sr.scheduled_time, '%H:%i:%s') AS current_scheduled_time,
                    sr.estimated_duration_value, sr.estimated_duration_unit
             FROM technician_reschedule_requests rr
             INNER JOIN service_requests sr ON BINARY sr.id = BINARY rr.request_id
             WHERE BINARY rr.id = BINARY ? FOR UPDATE`,
            [req.params.id]
        );
        if (!rows.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: "Reschedule request not found." });
        }
        const review = rows[0];
        if (review.review_status !== "pending" || !RESCHEDULABLE_STATUSES.has(String(review.request_status).toLowerCase()) || String(review.current_technician_id) !== String(review.technician_id)) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "This reschedule request is no longer eligible. Refresh the review queue." });
        }

        if (decision === "approve") {
            const [conflicts] = await connection.query(
                `SELECT id, request_code FROM service_requests
                 WHERE technician_id = ? AND scheduled_date = ? AND id <> ?
                   AND status NOT IN ('completed', 'cancelled')
                   AND ((? IS NULL AND scheduled_time IS NULL) OR (? IS NOT NULL AND (scheduled_time = ? OR scheduled_time IS NULL)))
                 LIMIT 1`,
                [review.technician_id, review.requested_date, review.request_id, review.requested_time, review.requested_time, review.requested_time]
            );
            if (conflicts.length) {
                await connection.rollback();
                return res.status(409).json({ success: false, message: `The technician already has a job scheduled on ${review.requested_date}${review.requested_time ? ` at ${review.requested_time}` : ""}.`, conflict: conflicts[0] });
            }

            const estimatedCompletionDate = review.estimated_duration_value && review.estimated_duration_unit
                ? calculateEstimatedCompletionDate(review.requested_date, review.estimated_duration_value, review.estimated_duration_unit)
                : null;
            await connection.query(
                `INSERT INTO schedule_history (id, request_id, old_technician_id, old_scheduled_date, old_scheduled_time,
                    new_technician_id, new_scheduled_date, new_scheduled_time, change_reason, changed_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [uuid(), review.request_id, review.technician_id, review.current_scheduled_date, review.current_scheduled_time, review.technician_id,
                    review.requested_date, review.requested_time, `Technician reschedule approved: ${review.reason}${remarks ? ` — ${remarks}` : ""}`, req.user.id]
            );
            await connection.query(
                `UPDATE service_requests SET scheduled_date = ?, scheduled_time = ?, estimated_completion_date = ?, updated_at = NOW() WHERE id = ?`,
                [review.requested_date, review.requested_time, estimatedCompletionDate, review.request_id]
            );
        }

        await connection.query(
            `UPDATE technician_reschedule_requests SET review_status = ?, review_remarks = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ? AND review_status = 'pending'`,
            [decision === "approve" ? "approved" : "rejected", remarks || null, req.user.id, review.id]
        );
        await connection.commit();
        return res.json({ success: true, message: decision === "approve" ? "Reschedule approved and the job schedule was updated." : "Reschedule request rejected." });
    } catch (error) {
        await connection.rollback();
        console.error("Review technician reschedule request error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to review this reschedule request." });
    } finally {
        connection.release();
    }
}

module.exports = {
    createTechnicianRescheduleRequest,
    getTechnicianRescheduleRequests,
    getAdminRescheduleRequests,
    reviewTechnicianRescheduleRequest
};
