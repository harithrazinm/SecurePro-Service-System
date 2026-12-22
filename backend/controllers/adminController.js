const pool = require("../config/db");
const crypto = require("crypto");
const { deleteLocalMediaIfUnreferenced } = require("../services/mediaAccess");
const { overdueSinceSql: REQUEST_OVERDUE_SINCE_SQL } = require("../services/requestOverdue");
const {
    normalizeEstimatedDuration,
    calculateEstimatedCompletionDate
} = require("../services/estimatedCompletion");


/*
 * ======================================================
 * GET ALL SERVICE REQUESTS
 * ======================================================
 */

async function getRequests(req, res) {

    try {

        const {
            status,
            service,
            search
        } = req.query;


        let sql = `
            SELECT
                sr.id,
                sr.request_code,
                sr.customer_name,
                sr.customer_phone,
                sr.customer_email,
                sr.customer_address,
                sr.customer_location_link,
                sr.admin_notes,
                sr.is_test,
                sr.status,
                sr.technician_id,

                DATE_FORMAT(sr.scheduled_date, '%Y-%m-%d') AS scheduled_date,
                TIME_FORMAT(sr.scheduled_time, '%H:%i:%s') AS scheduled_time,
                sr.estimated_duration_value,
                sr.estimated_duration_unit,
                DATE_FORMAT(sr.estimated_completion_date, '%Y-%m-%d') AS estimated_completion_date,
                DATE_FORMAT(sr.assigned_at, '%Y-%m-%d %H:%i:%s') AS assigned_at,
                ${REQUEST_OVERDUE_SINCE_SQL},
                DATE_FORMAT(sr.technician_started_at, '%Y-%m-%d %H:%i:%s') AS technician_started_at,

                DATE_FORMAT(sr.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
                DATE_FORMAT(sr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,

                s.service_code,
                s.name_en AS service_name_en,
                s.name_ms AS service_name_ms,

                u.name AS technician_name

            FROM service_requests sr

            INNER JOIN services s
                ON sr.service_id = s.id

            LEFT JOIN users u
                ON sr.technician_id = u.id
        `;


        const conditions = [];
        const params = [];


        if (status) {

            conditions.push(
                "sr.status = ?"
            );

            params.push(status);

        }


        if (service) {

            conditions.push(
                "s.service_code = ?"
            );

            params.push(service);

        }


        if (search) {

            conditions.push(`
                (
                    sr.request_code LIKE ?
                    OR sr.customer_name LIKE ?
                    OR sr.customer_phone LIKE ?
                    OR sr.customer_email LIKE ?
                )
            `);

            const searchValue =
                `%${search}%`;

            params.push(
                searchValue,
                searchValue,
                searchValue,
                searchValue
            );

        }


        if (conditions.length > 0) {

            sql +=
                " WHERE " +
                conditions.join(" AND ");

        }


        sql += `
            ORDER BY
                sr.scheduled_date IS NULL ASC,
                sr.scheduled_date ASC,
                sr.scheduled_time ASC,
                sr.created_at DESC
        `;


        const [requests] =
            await pool.query(
                sql,
                params
            );


        res.set("Cache-Control", "no-store");
        return res.json({

            success: true,

            data:
                requests.map(
                    request => ({

                        id:
                            request.id,

                        request_code:
                            request.request_code,

                        service: {

                            code:
                                request.service_code,

                            name: {

                                en:
                                    request.service_name_en,

                                ms:
                                    request.service_name_ms

                            }

                        },

                        customer: {

                            name:
                                request.customer_name,

                            phone:
                                request.customer_phone,

                            email:
                                request.customer_email,

                            address:
                                request.customer_address,

                            location_link:
                                request.customer_location_link || null

                        },

                        status:
                            request.status,

                        is_test:
                            Boolean(request.is_test),

                        admin_notes:
                            request.admin_notes,

                        technician:
                            request.technician_id
                                ? {

                                    id:
                                        request.technician_id,

                                    name:
                                        request.technician_name

                                }
                                : null,

                        schedule: {

                            date:
                                request.scheduled_date,

                            time:
                                request.scheduled_time,

                            estimated_duration_value:
                                request.estimated_duration_value,

                            estimated_duration_unit:
                                request.estimated_duration_unit,

                            estimated_completion_date:
                                request.estimated_completion_date

                        },

                        assigned_at:
                            request.assigned_at,

                        overdue_since:
                            request.overdue_since,

                        technician_started_at:
                            request.technician_started_at,

                        created_at:
                            request.created_at,

                        updated_at:
                            request.updated_at

                    })
                )

        });

    } catch (error) {

        console.error(
            "Get admin requests error:",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Unable to retrieve service requests."

        });

    }

}


/* ======================================================
   MARK / UNMARK A REQUEST AS TEST DATA
====================================================== */
async function setRequestTestFlag(req, res) {
    const requestId = String(req.params.id || "").trim();
    const confirmationCode = String(req.body?.confirmationCode || "").trim().toUpperCase();
    const isTest = req.body?.isTest;
    if (!requestId || !confirmationCode || typeof isTest !== "boolean") {
        return res.status(400).json({ success: false, message: "Type PROCEED and choose whether this request is test data." });
    }

    let connection;
    let transactionStarted = false;
    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;
        const [rows] = await connection.query(
            "SELECT request_code FROM service_requests WHERE id = ? LIMIT 1 FOR UPDATE",
            [requestId]
        );
        if (!rows.length) return res.status(404).json({ success: false, message: "Request not found." });
        if (confirmationCode !== "PROCEED") {
            return res.status(400).json({ success: false, message: "Confirmation did not match. No changes were made." });
        }

        await connection.query("UPDATE service_requests SET is_test = ? WHERE id = ?", [isTest ? 1 : 0, requestId]);
        await connection.commit();
        transactionStarted = false;
        return res.json({
            success: true,
            message: isTest ? "Request marked as test data." : "Test marker removed from the request."
        });
    } catch (error) {
        console.error("Update test request marker error:", error.message);
        return res.status(500).json({ success: false, message: "Unable to update the test marker." });
    } finally {
        if (connection) {
            if (transactionStarted) await connection.rollback().catch(() => {});
            connection.release();
        }
    }
}


/* ======================================================
   DELETE A MARKED TEST REQUEST AND ITS RELATED TEST DATA
====================================================== */
async function deleteTestRequest(req, res) {
    const requestId = String(req.params.id || "").trim();
    const confirmationCode = String(req.body?.confirmationCode || "").trim().toUpperCase();
    if (!requestId || !confirmationCode) {
        return res.status(400).json({ success: false, message: "Type PROCEED to confirm deletion." });
    }

    let connection;
    let transactionStarted = false;
    let requestCode;
    let mediaReferences = [];

    try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;
        const [rows] = await connection.query(
            `SELECT id, request_code, is_test
             FROM service_requests
             WHERE id = ?
             LIMIT 1
             FOR UPDATE`,
            [requestId]
        );
        if (!rows.length) return res.status(404).json({ success: false, message: "Request not found." });
        const request = rows[0];
        requestCode = String(request.request_code || "");
        if (confirmationCode !== "PROCEED") {
            return res.status(400).json({ success: false, message: "Confirmation did not match. Nothing was deleted." });
        }
        if (!Number(request.is_test)) {
            return res.status(409).json({ success: false, message: "Only requests explicitly marked as test data can be deleted here." });
        }

        const [referrals] = await connection.query(
            "SELECT COUNT(*) AS usage_count FROM referral_usages WHERE request_id = ?",
            [requestId]
        );
        if (Number(referrals[0]?.usage_count)) {
            return res.status(409).json({
                success: false,
                message: "This request has referral usage history. It was not deleted; remove or resolve that record through the referral workflow first."
            });
        }

        const [mediaRows] = await connection.query(
            `SELECT file_path AS media_ref FROM customer_photos WHERE request_id = ?
             UNION ALL
             SELECT file_path AS media_ref FROM service_report_media WHERE request_id = ?
             UNION ALL
             SELECT report_file_path AS media_ref FROM service_reports WHERE request_id = ? AND report_file_path IS NOT NULL
             UNION ALL
             SELECT tp.file_path AS media_ref
             FROM technician_photos tp
             INNER JOIN technician_reports tr ON tr.id = tp.report_id
             WHERE tr.request_id = ?
             UNION ALL
             SELECT quotation_file_url AS media_ref FROM quotations WHERE request_id = ? AND quotation_file_url IS NOT NULL
             UNION ALL
             SELECT payment_proof_url AS media_ref FROM quotations WHERE request_id = ? AND payment_proof_url IS NOT NULL
             UNION ALL
             SELECT invoice_file_url AS media_ref FROM invoices WHERE request_id = ? AND invoice_file_url IS NOT NULL
             UNION ALL
             SELECT ip.payment_proof_url AS media_ref
             FROM invoice_payments ip
             INNER JOIN invoices i ON i.id = ip.invoice_id
             WHERE i.request_id = ? AND ip.payment_proof_url IS NOT NULL`,
            Array(8).fill(requestId)
        );
        mediaReferences = mediaRows.map(row => row.media_ref).filter(Boolean);

        // Explicitly remove payment children before invoices; other request
        // children are removed by the existing foreign-key cascades. Any
        // unexpected restrictive relation aborts the transaction safely.
        await connection.query(
            `DELETE FROM invoice_payments
             WHERE invoice_id IN (SELECT id FROM invoices WHERE request_id = ?)`,
            [requestId]
        );
        await connection.query("DELETE FROM invoices WHERE request_id = ?", [requestId]);
        await connection.query("DELETE FROM quotations WHERE request_id = ?", [requestId]);
        const [result] = await connection.query(
            "DELETE FROM service_requests WHERE id = ? AND is_test = 1",
            [requestId]
        );
        if (!result.affectedRows) {
            return res.status(409).json({ success: false, message: "The request changed and could not be deleted." });
        }

        await connection.commit();
        transactionStarted = false;

        const cleanupResults = await Promise.allSettled(
            mediaReferences.map(reference => deleteLocalMediaIfUnreferenced(reference))
        );
        const failedCleanups = cleanupResults.filter(result => result.status === "rejected").length;
        if (failedCleanups) {
            console.warn(`Test request ${requestCode} was deleted, but ${failedCleanups} local media file(s) need cleanup.`);
        }

        return res.json({
            success: true,
            message: `Test request ${requestCode} and its linked records were deleted.`,
            mediaCleanupWarning: failedCleanups > 0
        });
    } catch (error) {
        console.error("Delete test request error:", error.message);
        return res.status(409).json({
            success: false,
            message: "Unable to safely delete this test request. Related records prevented deletion; no database changes were kept."
        });
    } finally {
        if (connection) {
            if (transactionStarted) await connection.rollback().catch(() => {});
            connection.release();
        }
    }
}


// ======================================================
// GET JOB PENDING REQUESTS
// ======================================================

async function getJobPendingRequests(req, res) {

    try {

        const [requests] =
            await pool.query(
                `
                SELECT

                    sr.id,
                    sr.request_code,
                    sr.customer_name,
                    sr.customer_phone,
                    sr.customer_email,
                    sr.status,
                    sr.technician_id,
                    DATE_FORMAT(sr.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
                    DATE_FORMAT(sr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
                    DATE_FORMAT(sr.scheduled_date, '%Y-%m-%d') AS scheduled_date,
                    TIME_FORMAT(sr.scheduled_time, '%H:%i:%s') AS scheduled_time,
                    DATE_FORMAT(sr.estimated_completion_date, '%Y-%m-%d') AS estimated_completion_date,
                    ${REQUEST_OVERDUE_SINCE_SQL},
                    DATE_FORMAT(sr.assigned_at, '%Y-%m-%d %H:%i:%s') AS assigned_at,
                    DATE_FORMAT(sr.technician_started_at, '%Y-%m-%d %H:%i:%s') AS technician_started_at,

                    u.name AS technician_name,

                    s.service_code,
                    s.name_en AS service_name_en,
                    s.name_ms AS service_name_ms,

                    DATE_FORMAT(q.payment_proof_uploaded_at, '%Y-%m-%d %H:%i:%s') AS payment_proof_uploaded_at

                FROM service_requests sr

                INNER JOIN services s
                    ON s.id = sr.service_id

                LEFT JOIN users u
                    ON u.id = sr.technician_id

                LEFT JOIN quotations q
                    ON q.request_id = sr.id
WHERE
    sr.status NOT IN (
        'completed',
        'cancelled'
    )
    AND (
        /* Keep work visible after it has moved beyond the payment gate. */
        sr.status IN (
            'assigned',
            'in_progress',
            'waiting_parts'
        )
        OR
        s.service_code IN (
            'troubleshoot_repair',
            'maintenance_service',
            'inspection'
        )
        OR (
            q.payment_status IN ('proof_uploaded', 'verified')
            AND q.payment_proof_url IS NOT NULL
            AND TRIM(q.payment_proof_url) <> ''
        )
        OR COALESCE(sr.updated_at, sr.created_at) <= DATE_SUB(NOW(), INTERVAL 48 HOUR)
    )

ORDER BY
    CASE sr.status
        WHEN 'pending' THEN 1
        WHEN 'assigned' THEN 2
        WHEN 'in_progress' THEN 3
        WHEN 'waiting_parts' THEN 4
        WHEN 'quotation_required' THEN 5
        WHEN 'awaiting_payment' THEN 6
        ELSE 7
    END ASC,
    q.payment_proof_uploaded_at DESC,
    sr.created_at DESC

                `
            );


        return res.json({

            success: true,

            data:
                requests.map(
                    request => ({

                        id:
                            request.id,

                        request_code:
                            request.request_code,


                        customer: {

                            name:
                                request.customer_name,

                            phone:
                                request.customer_phone,

                            email:
                                request.customer_email

                        },


                        service: {

                            code:
                                request.service_code ||
                                null,

                            name:
                                request.service_name_en ||
                                request.service_name_ms ||
                                "Service"

                        },


                        status:
                            request.status,


                        technician:
                            request.technician_id
                                ? {

                                    id:
                                        request.technician_id,

                                    name:
                                        request.technician_name

                                }
                                : null,


                        scheduled_date:
                            request.scheduled_date,


                        scheduled_time:
                            request.scheduled_time,

                        estimated_completion_date:
                            request.estimated_completion_date,


                        payment_proof_uploaded_at:
                            request.payment_proof_uploaded_at,

                        overdue_since:
                            request.overdue_since,

                        assigned_at:
                            request.assigned_at,

                        technician_started_at:
                            request.technician_started_at,


                        created_at:
                            request.created_at,


                        updated_at:
                            request.updated_at

                    })
                )

        });

    } catch (error) {

        console.error(
            "Get job pending requests error:",
            error
        );


        return res.status(500).json({

            success: false,

            message:
                "Unable to retrieve job pending requests."

        });

    }

}

/*
 * ======================================================
 * GET REQUEST DETAILS
 *
 * GET /api/admin/requests/:id
 * ======================================================
 */

async function getRequestById(req, res) {

    try {

        const {
            id
        } = req.params;


        /* ==================================================
           REQUEST
        ================================================== */

        const [requests] =
            await pool.query(
                `
                SELECT
                    sr.*,

                    DATE_FORMAT(sr.scheduled_date, '%Y-%m-%d') AS scheduled_date_formatted,
                    TIME_FORMAT(sr.scheduled_time, '%H:%i:%s') AS scheduled_time_formatted,
                    DATE_FORMAT(sr.estimated_completion_date, '%Y-%m-%d') AS estimated_completion_date_formatted,
                    DATE_FORMAT(sr.assigned_at, '%Y-%m-%d %H:%i:%s') AS assigned_at_formatted,
                    DATE_FORMAT(sr.admin_notes_updated_at, '%Y-%m-%d %H:%i:%s') AS admin_notes_updated_at_formatted,
                    DATE_FORMAT(sr.created_at, '%Y-%m-%d %H:%i:%s') AS created_at_formatted,
                    DATE_FORMAT(sr.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at_formatted,
                    DATE_FORMAT(sr.completed_at, '%Y-%m-%d %H:%i:%s') AS completed_at_formatted,

                    s.service_code,
                    s.name_en AS service_name_en,
                    s.name_ms AS service_name_ms

                FROM service_requests sr

                INNER JOIN services s
                    ON sr.service_id = s.id

                WHERE sr.id = ?

                LIMIT 1
                `,
                [id]
            );


        if (requests.length === 0) {

            return res.status(404).json({

                success: false,

                message:
                    "Service request not found."

            });

        }


        const request =
            requests[0];


        /* ==================================================
           ANSWERS
        ================================================== */

        const [answers] =
            await pool.query(
                `
                SELECT

                    ra.id,
                    ra.question_id,

                    ra.text_value,
                    ra.number_value,
                    ra.unit,

                    sq.question_code,
                    sq.title_en,
                    sq.title_ms,

                    sq.description_en,
                    sq.description_ms,

                    sq.question_type

                FROM request_answers ra

                INNER JOIN service_questions sq
                    ON ra.question_id = sq.id

                WHERE ra.request_id = ?

                ORDER BY ra.id ASC
                `,
                [id]
            );


        const [selectedOptions] =
            await pool.query(
                `
                SELECT

                    sao.answer_id,
                    sao.option_id,

                    qo.option_value,
                    qo.label_en,
                    qo.label_ms

                FROM request_answer_options sao

                INNER JOIN question_options qo
                    ON sao.option_id = qo.id

                INNER JOIN request_answers ra
                    ON sao.answer_id = ra.id

                WHERE ra.request_id = ?

                ORDER BY sao.answer_id ASC
                `,
                [id]
            );


        /* ==================================================
           CUSTOMER PHOTOS
        ================================================== */

        const [photos] =
            await pool.query(
                `
                SELECT

                    id,
                    request_id,
                    file_name,
                    file_path,
                    uploaded_at

                FROM customer_photos

                WHERE request_id = ?

                ORDER BY uploaded_at ASC
                `,
                [id]
            );


        /* ==================================================
           LATEST FINAL TECHNICIAN REPORT
        ================================================== */

        const [reports] =
            await pool.query(
                `
                SELECT

                    sr.id,
                    sr.request_id,
                    sr.technician_id,

                    sr.report_type,
                    sr.progress_number,
                    sr.report_title,

                    sr.work_performed,
                    sr.findings,
                    sr.materials_used,
                    sr.technician_notes,

                    sr.reported_by,

                    sr.report_file_path,

                    sr.status,

                    sr.submitted_at,
                    sr.reviewed_at,
                    sr.reviewed_by,

                    sr.review_remarks,

                    sr.created_at,
                    sr.updated_at

                FROM service_reports sr

                WHERE sr.request_id = ?

                  AND sr.report_type = 'final'

                ORDER BY
                    sr.created_at DESC

                LIMIT 1
                `,
                [id]
            );


        const report =
            reports.length > 0
                ? reports[0]
                : null;


        /* ==================================================
           COMPLETION MEDIA
        ================================================== */

        let completionMedia = [];


        if (report) {

            const [media] =
                await pool.query(
                    `
                    SELECT

                        id,
                        report_id,
                        request_id,
                        technician_id,

                        media_type,

                        file_name,
                        file_path,

                        mime_type,
                        file_size,

                        uploaded_at

                    FROM service_report_media

                    WHERE report_id = ?

                      AND request_id = ?

                    ORDER BY uploaded_at ASC
                    `,
                    [
                        report.id,
                        id
                    ]
                );


            completionMedia =
                media;

        }


        /* ==================================================
           SERVICE REPORT TIMELINE
        ================================================== */

        const [progressReports] =
            await pool.query(
                `
                SELECT

                    sr.id,
                    sr.request_id,
                    sr.technician_id,

                    sr.reported_by,

                    sr.report_type,
                    sr.progress_number,
                    sr.report_title,

                    sr.work_performed,
                    sr.findings,
                    sr.materials_used,
                    sr.technician_notes,

                    sr.status,

                    sr.submitted_at,
                    sr.reviewed_at,
                    sr.reviewed_by,
                    sr.review_remarks,

                    sr.created_at,
                    sr.updated_at

                FROM service_reports sr

                WHERE sr.request_id = ?

                ORDER BY
                    sr.created_at ASC
                `,
                [id]
            );


        const progressReportIds =
            progressReports.map(
                report => report.id
            );


        let progressMedia = [];


        if (
            progressReportIds.length
        ) {

            const placeholders =
                progressReportIds
                    .map(() => "?")
                    .join(",");


            const [mediaRows] =
                await pool.query(
                    `
                    SELECT

                        id,
                        report_id,
                        request_id,
                        technician_id,

                        media_type,

                        file_name,
                        file_path,

                        mime_type,
                        file_size,

                        uploaded_at

                    FROM service_report_media

                    WHERE report_id IN (${placeholders})

                    ORDER BY uploaded_at ASC
                    `,
                    progressReportIds
                );


            progressMedia =
                mediaRows;

        }


        const progressMediaMap =
            new Map();


        progressReports.forEach(
            report => {

                progressMediaMap.set(
                    report.id,
                    []
                );

            }
        );


        progressMedia.forEach(
            media => {

                const items =
                    progressMediaMap.get(
                        media.report_id
                    );


                if (items) {

                    items.push(
                        media
                    );

                }

            }
        );


        progressReports.forEach(
            report => {

                report.media =
                    progressMediaMap.get(
                        report.id
                    ) || [];

            }
        );


        /* ==================================================
           TECHNICIAN
        ================================================== */

        let technician = null;


        if (
            request.technician_id
        ) {

            const [technicians] =
                await pool.query(
                    `
                    SELECT

                        id,
                        name,
                        email,
                        status

                    FROM users

                    WHERE id = ?

                      AND role = 'technician'

                    LIMIT 1
                    `,
                    [
                        request.technician_id
                    ]
                );


            if (
                technicians.length > 0
            ) {

                technician =
                    technicians[0];

            }

        }


        /* ==================================================
           QUOTATIONS
        ================================================== */

        const [quotations] =
            await pool.query(
                `
                SELECT

                    id,
                    quotation_number,
                    quotation_type,

                    subtotal,
                    discount,
                    tax,
                    delivery_charge,
                    total,

                    validity_days,

                    notes,
                    terms,

                    quotation_file_url,
                    quotation_file_name,

                    payment_status,
                    payment_proof_url,
                    payment_proof_name,
                    payment_proof_uploaded_at,

                    status,
                    sent_at,

                    follow_up_1_sent_at,
                    follow_up_2_sent_at,

                    created_at,
                    updated_at

                FROM quotations

                WHERE request_id = ?

                ORDER BY
                    created_at DESC
                `,
                [id]
            );


        const originalQuotation =
            quotations.find(
                quotation =>
                    quotation.quotation_type ===
                    "original"
            ) || null;


        const finalQuotation =
            quotations.find(
                quotation =>
                    quotation.quotation_type ===
                    "final"
            ) || null;


        /* ==================================================
           FINAL INVOICES + PAYMENT PROOFS
        ================================================== */

        const [invoices] =
            await pool.query(
                `
                SELECT

                    i.*,

                    u.name AS created_by_name

                FROM invoices i

                LEFT JOIN users u
                    ON u.id = i.created_by

                WHERE i.request_id = ?

                ORDER BY
                    i.created_at DESC
                `,
                [id]
            );


        for (
            const invoice of invoices
        ) {

            const [payments] =
                await pool.query(
                    `
                    SELECT

                        ip.*,

                        u.name AS verified_by_name

                    FROM invoice_payments ip

                    LEFT JOIN users u
                        ON u.id = ip.verified_by

                    WHERE ip.invoice_id = ?

                    ORDER BY ip.submitted_at DESC
                    `,
                    [
                        invoice.id
                    ]
                );


            invoice.payments =
                payments;

        }


        /* ==================================================
           RESPONSE
        ================================================== */

        return res.json({

            success: true,

            data: {

                id:
                    request.id,

                request_code:
                    request.request_code,

                filled_by:
                    request.filled_by || "customer",


                service: {

                    id:
                        request.service_id,

                    code:
                        request.service_code,

                    name: {

                        en:
                            request.service_name_en,

                        ms:
                            request.service_name_ms

                    }

                },


                customer: {

                    name:
                        request.customer_name,

                    phone:
                        request.customer_phone,

                    email:
                        request.customer_email,

                    address:
                        request.customer_address,

                    location_link:
                        request.customer_location_link || null,

                    notes:
                        request.customer_notes

                },


                status:
                    request.status,


                technician:
                    technician,


                schedule: {

                    date:
                        request.scheduled_date_formatted,

                    time:
                        request.scheduled_time_formatted,

                    estimated_completion_date:
                        request.estimated_completion_date_formatted

                },

                scheduled_date:
                    request.scheduled_date_formatted,

                scheduled_time:
                    request.scheduled_time_formatted,

                estimated_duration_value:
                    request.estimated_duration_value,

                estimated_duration_unit:
                    request.estimated_duration_unit,

                estimated_completion_date:
                    request.estimated_completion_date_formatted,


                assigned_at:
                    request.assigned_at_formatted,


                admin_notes:
                    request.admin_notes,


                admin_notes_updated_at:
                    request.admin_notes_updated_at_formatted,


                quotations: {

                    original:
                        originalQuotation,

                    final:
                        finalQuotation

                },


                invoices:
                    invoices,


                answers:
                    answers.map(
                        answer => ({

                            id:
                                answer.id,

                            question_id:
                                answer.question_id,

                            question_code:
                                answer.question_code,

                            question: {

                                en:
                                    answer.title_en,

                                ms:
                                    answer.title_ms

                            },

                            description: {

                                en:
                                    answer.description_en,

                                ms:
                                    answer.description_ms

                            },

                            type:
                                answer.question_type,

                            text_value:
                                answer.text_value,

                            number_value:
                                answer.number_value,

                            unit:
                                answer.unit,

                            options:
                                selectedOptions.filter(
                                    option =>
                                        option.answer_id ===
                                        answer.id
                                )

                        })
                    ),


                photos:
                    photos,


                report:
                    report,


                progress_reports:
                    progressReports,


                completion_media:
                    completionMedia,


                created_at:
                    request.created_at_formatted,

                updated_at:
                    request.updated_at_formatted,

                completed_at:
                    request.completed_at_formatted

            }

        });

    } catch (error) {

        console.error(
            "Get request details error:",
            error
        );


        return res.status(500).json({

            success: false,

            message:
                "Unable to retrieve request details."

        });

    }

}


/*
 * ======================================================
 * GET DASHBOARD SUMMARY
 * ======================================================
 */

async function getDashboardSummary(req, res) {

    try {

        const [rows] =
            await pool.query(
                `
                SELECT

                    COUNT(*) AS total,

                    SUM(
                        status = 'pending'
                    ) AS pending,

                    SUM(
                        status = 'assigned'
                    ) AS assigned,

                    SUM(
                        status = 'in_progress'
                    ) AS in_progress,

                    SUM(
                        status = 'waiting_parts'
                    ) AS waiting_parts,

                    SUM(
                        status = 'awaiting_payment'
                    ) AS awaiting_payment,

                    SUM(
                        status = 'completed'
                    ) AS completed,

                    SUM(
                        status = 'cancelled'
                    ) AS cancelled,

                    SUM(
                        filled_by = 'customer'
                    ) AS customer_filled_total,

                    SUM(
                        filled_by = 'admin'
                    ) AS admin_filled_total

                -- Count the same rows returned by GET /admin/requests (Work Orders).
                -- Deleted requests no longer have a service_requests row.
                FROM service_requests sr
                INNER JOIN services s ON sr.service_id = s.id
                `
            );


        res.set("Cache-Control", "no-store");
        return res.json({

            success: true,

            data:
                rows[0]

        });

    } catch (error) {

        console.error(
            "Dashboard summary error:",
            error
        );


        return res.status(500).json({

            success: false,

            message:
                "Unable to retrieve dashboard summary."

        });

    }

}


/*
 * ======================================================
 * GET ACTIVE TECHNICIANS
 * ======================================================
 */

async function getTechnicians(req, res) {

    try {

        const [technicians] =
            await pool.query(
                `
                SELECT

                    id,
                    name,
                    email,
                    status

                FROM users

                WHERE
                    role = 'technician'

                    AND status = 'active'

                ORDER BY
                    name ASC
                `
            );


        return res.json({

            success: true,

            data:
                technicians

        });

    } catch (error) {

        console.error(
            "Get technicians error:",
            error
        );


        return res.status(500).json({

            success: false,

            message:
                "Unable to retrieve technicians."

        });

    }

}


/*
 * ======================================================
 * UPDATE SERVICE REQUEST
 *
 * PUT /api/admin/requests/:id
 *
 * IMPORTANT:
 *
 * completed is ONLY allowed after payment verification.
 * ======================================================
 */

async function updateRequest(req, res) {

    const connection =
        await pool.getConnection();


    try {

        const requestId =
            req.params.id;


        const {
            status,
            technician_id,
            scheduled_date,
            scheduled_time,
            estimated_duration_value,
            estimated_duration_unit,
            admin_notes,
            filled_by
        } = req.body;


        const [requests] =
            await connection.query(
                `
                SELECT

                    id,
                    service_id,
                    status,
                    filled_by,
                    technician_id,
                    DATE_FORMAT(scheduled_date, '%Y-%m-%d') AS scheduled_date,
                    scheduled_time,
                    estimated_duration_value,
                    estimated_duration_unit,
                    DATE_FORMAT(estimated_completion_date, '%Y-%m-%d') AS estimated_completion_date,
                    admin_notes

                FROM service_requests

                WHERE id = ?

                LIMIT 1
                `,
                [
                    requestId
                ]
            );


        if (
            requests.length === 0
        ) {

            return res.status(404).json({

                success: false,

                message:
                    "Service request not found."

            });

        }


        const request =
            requests[0];

        if (
            filled_by !== undefined &&
            !["customer", "admin"].includes(filled_by)
        ) {
            return res.status(400).json({
                success: false,
                message: "Form source must be customer or admin."
            });
        }


        const [serviceRows] =
            await connection.query(
                `
                SELECT service_code
                FROM services
                WHERE id = ?
                LIMIT 1
                `,
                [request.service_id]
            );


        const serviceCode =
            serviceRows[0]?.service_code ||
            null;


        const allowedStatuses = [

            "pending",

            "assigned",

            "in_progress",

            "waiting_parts",

            "awaiting_payment",

            "quotation_required",

            "completed",

            "cancelled"

        ];


        if (
            status &&
            !allowedStatuses.includes(status)
        ) {

            return res.status(400).json({

                success: false,

                message:
                    "Invalid request status."

            });

        }


        if (technician_id) {

            /*
             * New System jobs require an approved quotation to be sent via
             * WhatsApp and the customer's payment proof uploaded before
             * technician assignment. Other service categories stay unchanged.
             */

            const technicianFirstServices = new Set([
                "troubleshoot_repair",
                "maintenance_service",
                "inspection"
            ]);
            const requiresNewSystemQuoteSteps = !technicianFirstServices.has(serviceCode);

            if (requiresNewSystemQuoteSteps) {
                const [whatsappRows] = await connection.query(
                    `SELECT id
                     FROM quotations
                     WHERE request_id = ?
                       AND (quotation_type = 'original' OR quotation_type IS NULL)
                       AND approval_status = 'approved'
                       AND whatsapp_sent_at IS NOT NULL
                     ORDER BY created_at DESC
                     LIMIT 1`,
                    [requestId]
                );

                if (!whatsappRows.length) {
                    return res.status(400).json({
                        success: false,
                        message: "Send the approved New System quotation via WhatsApp before assigning a technician."
                    });
                }

                const [paymentProofRows] = await connection.query(
                    `
                SELECT
                    id,
                    payment_proof_url,
                    payment_status,
                    payment_proof_uploaded_at

                FROM quotations

                WHERE
                    request_id = ?

                    AND payment_proof_url IS NOT NULL

                    AND TRIM(payment_proof_url) <> ''

                    AND payment_status = 'proof_uploaded'
                    AND whatsapp_sent_at IS NOT NULL
                    AND approval_status = 'approved'
                    AND (quotation_type = 'original' OR quotation_type IS NULL)

                ORDER BY
                    payment_proof_uploaded_at DESC

                LIMIT 1
                    `,
                    [requestId]
                );


                if (!paymentProofRows.length) {
                    return res.status(400).json({
                        success: false,
                        message: "Technician cannot be assigned yet. Please upload the customer's quotation payment proof first."
                    });
                }
            }


            /*
             * =====================================================
             * TECHNICIAN VALIDATION
             * =====================================================
             */

            const [technicians] =
                await connection.query(
                    `
            SELECT
                id,
                name,
                email

            FROM users

            WHERE
                id = ?

                AND role = 'technician'

                AND status = 'active'

            LIMIT 1
            `,
                    [
                        technician_id
                    ]
                );


            if (
                technicians.length === 0
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Selected technician is not valid or inactive."

                });

            }

        }

        let finalStatus =
            status !== undefined &&
                status !== null &&
                status !== ""
                ? status
                : request.status;


        const finalTechnician =
            technician_id !== undefined
                ? (
                    technician_id ||
                    null
                )
                : request.technician_id;


        /* ==================================================
           COMPLETED PROTECTION
        ================================================== */

        if (
            finalStatus === "completed"
        ) {

            const [paidInvoices] =
                await connection.query(
                    `
                    SELECT
                        id

                    FROM invoices

                    WHERE request_id = ?

                      AND status = 'paid'

                    LIMIT 1
                    `,
                    [
                        requestId
                    ]
                );


            if (
                !paidInvoices.length
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "This service request cannot be marked completed until the final invoice payment is verified."

                });

            }

        }


        const finalScheduledDate =
            scheduled_date !== undefined
                ? (
                    scheduled_date ||
                    null
                )
                : request.scheduled_date;


        const finalScheduledTime =
            scheduled_time !== undefined
                ? (
                    scheduled_time ||
                    null
                )
                : request.scheduled_time;

        let finalEstimatedDuration;
        try {
            finalEstimatedDuration =
                estimated_duration_value !== undefined || estimated_duration_unit !== undefined
                    ? normalizeEstimatedDuration(
                        estimated_duration_value !== undefined
                            ? estimated_duration_value
                            : request.estimated_duration_value,
                        estimated_duration_unit !== undefined
                            ? estimated_duration_unit
                            : request.estimated_duration_unit
                    )
                    : normalizeEstimatedDuration(
                        request.estimated_duration_value,
                        request.estimated_duration_unit
                    );
        } catch (error) {
            return res.status(400).json({
                success: false,
                message: error.message || "Choose a valid estimated duration."
            });
        }

        if (!finalTechnician) {
            finalEstimatedDuration = null;
        }

        if (finalTechnician && technician_id !== undefined && !finalEstimatedDuration) {
            return res.status(400).json({
                success: false,
                message: "Estimated completion time is required when assigning a technician."
            });
        }

        const finalEstimatedCompletionDate = finalTechnician && finalScheduledDate && finalEstimatedDuration
            ? calculateEstimatedCompletionDate(
                finalScheduledDate,
                finalEstimatedDuration.value,
                finalEstimatedDuration.unit
            )
            : null;


        const finalAdminNotes =
            admin_notes !== undefined
                ? (
                    admin_notes ||
                    null
                )
                : request.admin_notes;

        const finalFilledBy =
            filled_by !== undefined
                ? filled_by
                : request.filled_by;


        if (
            finalTechnician &&
            !finalScheduledDate
        ) {

            return res.status(400).json({

                success: false,

                message:
                    "Scheduled date is required when assigning a technician."

            });

        }


        await connection.beginTransaction();


        await connection.query(
            `
            UPDATE service_requests

            SET

                status = ?,

                technician_id = ?,

                scheduled_date = ?,

                scheduled_time = ?,

                estimated_duration_value = ?,

                estimated_duration_unit = ?,

                estimated_completion_date = ?,

                assigned_at =
                    CASE

                        WHEN ? IS NOT NULL

                        THEN
                            CASE
                                WHEN ? = 1 THEN NOW()
                                ELSE COALESCE(assigned_at, NOW())
                            END

                        ELSE
                            assigned_at

                    END,

                technician_started_at =
                    CASE
                        WHEN ? = 1 THEN NOW()
                        ELSE technician_started_at
                    END,

                admin_notes = ?,

                filled_by = ?,

                admin_notes_updated_at =
                    CASE

                        WHEN ? IS NOT NULL

                        THEN
                            NOW()

                        ELSE
                            admin_notes_updated_at

                    END,

                admin_notes_updated_by =
                    CASE

                        WHEN ? IS NOT NULL
                        THEN ?

                        ELSE
                            admin_notes_updated_by

                    END,

                updated_at = NOW()

            WHERE id = ?
            `,
            [

                finalStatus,

                finalTechnician,

                finalScheduledDate,

                finalScheduledTime,

                finalEstimatedDuration?.value || null,

                finalEstimatedDuration?.unit || null,

                finalEstimatedCompletionDate,

                finalTechnician,

                Boolean(
                    finalTechnician &&
                    (String(finalTechnician) !== String(request.technician_id || "") || request.status !== "assigned")
                ) ? 1 : 0,

                request.status !== "in_progress" && finalStatus === "in_progress" ? 1 : 0,

                finalAdminNotes,

                finalFilledBy,

                admin_notes !== undefined
                    ? finalAdminNotes
                    : null,

                admin_notes !== undefined
                    ? finalAdminNotes
                    : null,

                req.user.id,

                requestId

            ]
        );


        if (
            request.status !==
            finalStatus
        ) {

            await connection.query(
                `
                INSERT INTO request_status_history
                (
                    id,
                    request_id,
                    old_status,
                    new_status,
                    changed_by,
                    remarks
                )

                VALUES (?, ?, ?, ?, ?, ?)
                `,
                [

                    crypto.randomUUID(),

                    requestId,

                    request.status,

                    finalStatus,

                    req.user.id,

                    finalAdminNotes ||
                    "Request updated by administrator."

                ]
            );

        }


        await connection.commit();


        const [updatedRequests] =
            await connection.query(
                `
                SELECT

                    sr.*,

                    u.id AS technician_user_id,

                    u.name AS technician_name,

                    u.email AS technician_email

                FROM service_requests sr

                LEFT JOIN users u
                    ON sr.technician_id = u.id

                WHERE sr.id = ?

                LIMIT 1
                `,
                [
                    requestId
                ]
            );


        const updated =
            updatedRequests[0];


        return res.json({

            success: true,

            message:
                "Service request updated successfully.",

            data: {

                id:
                    updated.id,

                request_code:
                    updated.request_code,

                filled_by:
                    updated.filled_by || "customer",

                status:
                    updated.status,

                technician:
                    updated.technician_user_id
                        ? {

                            id:
                                updated.technician_user_id,

                            name:
                                updated.technician_name,

                            email:
                                updated.technician_email

                        }
                        : null,

                scheduled_date:
                    updated.scheduled_date,

                scheduled_time:
                    updated.scheduled_time,

                estimated_duration_value:
                    updated.estimated_duration_value,

                estimated_duration_unit:
                    updated.estimated_duration_unit,

                estimated_completion_date:
                    updated.estimated_completion_date,

                admin_notes:
                    updated.admin_notes,

                updated_at:
                    updated.updated_at

            }

        });


    } catch (error) {

        try {

            await connection.rollback();

        } catch (
        rollbackError
        ) {

            console.error(
                "Rollback error:",
                rollbackError
            );

        }


        console.error(
            "Update request error:",
            error
        );


        return res.status(500).json({

            success: false,

            message:
                "Unable to update service request."

        });

    } finally {

        connection.release();

    }

}


/*
 * ======================================================
 * REVIEW TECHNICIAN FINAL WORK REPORT
 *
 * POST /api/admin/requests/:id/review-report
 *
 * APPROVE:
 *
 * report = approved
 * request = awaiting_payment
 *
 * REJECT:
 *
 * report = rejected
 * request = in_progress
 *
 * This allows technician to revise and resubmit.
 * ======================================================
 */

async function reviewTechnicianReport(req, res) {

    const connection =
        await pool.getConnection();


    try {

        const requestId =
            req.params.id;


        const adminId =
            req.user.id;


        const action =
            String(
                req.body.action ||
                ""
            )
                .trim()
                .toLowerCase();


        const reason =
            String(
                req.body.reason ||
                ""
            )
                .trim();


        /* ==================================================
           VALIDATE ACTION
        ================================================== */

        if (
            action !== "approve" &&
            action !== "reject"
        ) {

            return res.status(400).json({

                success: false,

                message:
                    "Action must be either approve or reject."

            });

        }


        /* ==================================================
           REJECTION REASON REQUIRED
        ================================================== */

        if (
            action === "reject" &&
            !reason
        ) {

            return res.status(400).json({

                success: false,

                message:
                    "A rejection reason is required."

            });

        }


        /* ==================================================
           GET REQUEST
        ================================================== */

        const [requests] =
            await connection.query(
                `
                SELECT

                    id,
                    service_id,
                    status,
                    technician_id

                FROM service_requests

                WHERE id = ?

                LIMIT 1
                `,
                [
                    requestId
                ]
            );


        if (
            !requests.length
        ) {

            return res.status(404).json({

                success: false,

                message:
                    "Service request not found."

            });

        }


        const request =
            requests[0];


        const [serviceRows] =
            await connection.query(
                `
                SELECT service_code
                FROM services
                WHERE id = ?
                LIMIT 1
                `,
                [request.service_id]
            );


        const serviceCode =
            serviceRows[0]?.service_code ||
            null;


        /* ==================================================
           REQUEST MUST HAVE TECHNICIAN
        ================================================== */

        if (
            !request.technician_id
        ) {

            return res.status(400).json({

                success: false,

                message:
                    "This request has no assigned technician."

            });

        }


        /* ==================================================
           GET LATEST FINAL REPORT ONLY
        ================================================== */

        const [reports] =
            await connection.query(
                `
                SELECT

                    id,

                    request_id,

                    technician_id,

                    report_type,

                    status,

                    work_performed,

                    findings,

                    materials_used,

                    technician_notes,

                    reported_by,

                    submitted_at

                FROM service_reports

                WHERE request_id = ?

                  AND technician_id = ?

                  AND report_type = 'final'

                ORDER BY
                    created_at DESC

                LIMIT 1
                `,
                [
                    requestId,
                    request.technician_id
                ]
            );


        if (
            !reports.length
        ) {

            return res.status(404).json({

                success: false,

                message:
                    "No final technician work report was found."

            });

        }


        const report =
            reports[0];


        /* ==================================================
           ONLY SUBMITTED REPORTS CAN BE REVIEWED
        ================================================== */

        if (
            report.status !==
            "submitted"
        ) {

            return res.status(400).json({

                success: false,

                message:
                    `This final technician report cannot be reviewed because its current status is "${report.status}".`

            });

        }


        /* ==================================================
           START TRANSACTION
        ================================================== */

        await connection.beginTransaction();


        /* ==================================================
           APPROVE FINAL REPORT
        ================================================== */

        if (
            action === "approve"
        ) {

            /* ----------------------------------------------
               APPROVE REPORT
            ---------------------------------------------- */

            await connection.query(
                `
                UPDATE service_reports

                SET

                    status =
                        'approved',

                    reviewed_at =
                        NOW(),

                    reviewed_by =
                        ?,

                    review_remarks =
                        NULL

                WHERE id = ?

                  AND request_id = ?

                  AND report_type = 'final'
                `,
                [
                    adminId,

                    report.id,

                    requestId
                ]
            );


            /* ----------------------------------------------
               MOVE REQUEST TO THE NEXT WORKFLOW STAGE
            ---------------------------------------------- */

            /*
             * Troubleshooting & Repair skips quotation completely.
             * Once Admin approves the technician's final inspection
             * report, the request goes directly to the final invoice
             * stage.
             */
            const nextStatus = 'awaiting_payment';

            const statusRemark =
                serviceCode === 'troubleshoot_repair'
                    ? 'Technician inspection report approved. Troubleshooting & Repair skips quotation and is ready for final invoice.'
                    : 'Technician final report approved. Awaiting final payment.';

            await connection.query(
                `
                UPDATE service_requests

                SET

                    status = ?,

                    completed_at =
                        NULL,

                    updated_at =
                        NOW()

                WHERE id = ?
                `,
                [
                    nextStatus,
                    requestId
                ]
            );


            /* ----------------------------------------------
               STATUS HISTORY
            ---------------------------------------------- */

            await connection.query(
                `
                INSERT INTO request_status_history
                (
                    id,
                    request_id,
                    old_status,
                    new_status,
                    changed_by,
                    remarks
                )

                VALUES (?, ?, ?, ?, ?, ?)
                `,
                [

                    crypto.randomUUID(),

                    requestId,

                    request.status,

                    nextStatus,

                    adminId,

                    statusRemark

                ]
            );


            await connection.commit();


            return res.json({

                success: true,

                message:
                    serviceCode === 'troubleshoot_repair'
                        ? "Technician inspection report approved successfully. Troubleshooting & Repair skips quotation and is now ready for final invoice upload."
                        : "Technician final report approved successfully. The service request is now awaiting payment.",

                data: {

                    request_id:
                        requestId,

                    report_id:
                        report.id,

                    report_status:
                        "approved",

                    request_status:
                        nextStatus

                }

            });

        }


        /* ==================================================
           REJECT FINAL REPORT
        ================================================== */

        await connection.query(
            `
            UPDATE service_reports

            SET

                status =
                    'rejected',

                reviewed_at =
                    NOW(),

                reviewed_by =
                    ?,

                review_remarks =
                    ?

            WHERE id = ?

              AND request_id = ?

              AND report_type = 'final'
            `,
            [
                adminId,

                reason,

                report.id,

                requestId
            ]
        );


        /* ==================================================
           RETURN REQUEST TO IN PROGRESS

           IMPORTANT:

           DO NOT USE "pending" HERE.

           Technician resubmission requires the request
           to remain in_progress.
        ================================================== */

        await connection.query(
            `
            UPDATE service_requests

            SET

                status =
                    'in_progress',

                completed_at =
                    NULL,

                updated_at =
                    NOW()

            WHERE id = ?
            `,
            [
                requestId
            ]
        );


        /* ==================================================
           STATUS HISTORY
        ================================================== */

        await connection.query(
            `
            INSERT INTO request_status_history
            (
                id,
                request_id,
                old_status,
                new_status,
                changed_by,
                remarks
            )

            VALUES (?, ?, ?, ?, ?, ?)
            `,
            [

                crypto.randomUUID(),

                requestId,

                request.status,

                "in_progress",

                adminId,

                `Technician final report rejected. Reason: ${reason}`

            ]
        );


        await connection.commit();


        return res.json({

            success: true,

            message:
                "Technician final report rejected. The technician can revise and resubmit the report.",

            data: {

                request_id:
                    requestId,

                report_id:
                    report.id,

                report_status:
                    "rejected",

                request_status:
                    "in_progress",

                review_remarks:
                    reason

            }

        });


    } catch (error) {

        try {

            await connection.rollback();

        } catch (
        rollbackError
        ) {

            console.error(
                "Rollback error:",
                rollbackError
            );

        }


        console.error(
            "Review technician report error:",
            error
        );


        return res.status(500).json({

            success: false,

            message:
                "Unable to review technician report."

        });

    } finally {

        connection.release();

    }

}


/*
 * ======================================================
 * EXPORTS
 * ======================================================
 */

module.exports = {

    getJobPendingRequests,

    setRequestTestFlag,

    deleteTestRequest,

    getRequests,

    getRequestById,

    getDashboardSummary,

    getTechnicians,

    updateRequest,

    reviewTechnicianReport

};
