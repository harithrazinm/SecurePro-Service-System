const crypto = require("crypto");
const fs = require("fs");
const pool = require("../config/db");
const {
    sendQuotationEmail,
    sendQuotationReviewEmail
} = require("../config/email");
const {
    createSignedMediaUrl,
    parseLocalReference,
    resolveReference,
    getReferenceMime,
    sanitizeDownloadName
} = require("../services/mediaStorage");
const {
    createPublicQuotationUrl,
    verifyPublicQuotationToken
} = require("../services/publicQuotationLink");
const { renderPublicPdfPage } = require("../services/publicPdfPage");
const { deleteLocalMediaIfUnreferenced } = require("../services/mediaAccess");
const { sendSuperAdminQuotationPush } = require("../services/firebasePush");


async function notifySuperAdminsOfQuotationReview({
    quotationNumber,
    requestCode,
    customerName,
    serviceName,
    revisionNumber
}) {
    let emailSent = 0;
    try {
        const recipientEmail = String(process.env.SUPER_ADMIN_NOTIFICATION_EMAIL || "").trim();
        if (!recipientEmail) {
            console.warn("Quotation review email not sent: SUPER_ADMIN_NOTIFICATION_EMAIL is not configured.");
        } else {
            const appUrl = String(process.env.PUBLIC_APP_URL || "https://sopro.my").replace(/\/+$/, "");
            const reviewUrl = `${appUrl}/super-admin/quotation-approval.html`;
            await sendQuotationReviewEmail({
                recipientEmail,
                recipientName: "Super Admin",
                quotationNumber,
                requestCode,
                customerName,
                serviceName,
                revisionNumber,
                reviewUrl
            });
            emailSent = 1;
        }
    } catch (error) {
        console.error("Super Admin quotation email notification error:", error.message);
    }

    const appUrl = String(process.env.PUBLIC_APP_URL || "https://sopro.my").replace(/\/+$/, "");
    const push = await sendSuperAdminQuotationPush({
        title: "Quotation needs your review",
        body: `${quotationNumber} · ${serviceName}${Number(revisionNumber) > 1 ? ` · Revision ${revisionNumber}` : ""}`,
        link: `${appUrl}/super-admin/quotation-approval.html`
    });

    return { sent: emailSent, total: 1, pushSent: push.sent, pushTotal: push.total };
}

function quotationReviewMessage(notification, revisionNumber) {
    const base = revisionNumber > 1
        ? "Revised quotation uploaded and submitted for Super Admin approval."
        : "Quotation uploaded successfully and submitted for Super Admin approval.";

    if (notification.sent > 0 && notification.pushSent > 0) {
        return `${base} Email and browser push notifications sent.`;
    }

    if (notification.sent > 0) {
        return `${base} Email notification sent to the configured Super Admin address.`;
    }

    if (notification.pushSent > 0) {
        return `${base} Browser push notification sent; email could not be sent. Check the SMTP settings.`;
    }

    return `${base} However, email and browser push notifications could not be sent. Check SMTP and Firebase push settings.`;
}


/* =========================================================
   GENERATE QUOTATION NUMBER
========================================================= */

async function generateQuotationNumber(connection) {

    const year =
        new Date().getFullYear();

    const [rows] =
        await connection.query(
            `
            SELECT quotation_number
            FROM quotations
            WHERE quotation_number LIKE ?
            ORDER BY created_at DESC
            LIMIT 1
            `,
            [
                `Q-${year}-%`
            ]
        );

    const lastNumber =
        rows[0]
            ? Number(
                rows[0]
                    .quotation_number
                    .split("-")
                    .pop()
            )
            : 0;

    return (
        `Q-${year}-` +
        String(lastNumber + 1)
            .padStart(4, "0")
    );
}


/* =========================================================
   GENERATE FINAL QUOTATION NUMBER
========================================================= */

async function generateFinalQuotationNumber(connection) {

    const year =
        new Date().getFullYear();

    const [rows] =
        await connection.query(
            `
            SELECT quotation_number
            FROM quotations
            WHERE quotation_number LIKE ?
            ORDER BY created_at DESC
            LIMIT 1
            `,
            [`FQ-${year}-%`]
        );

    const lastNumber =
        rows[0]
            ? Number(rows[0].quotation_number.split("-").pop())
            : 0;

    return (
        `FQ-${year}-` +
        String(lastNumber + 1).padStart(4, "0")
    );
}


/* =========================================================
   QUOTATION SELECT
========================================================= */

const quotationSelect = `
    SELECT
        q.*,

        r.request_code,
        r.customer_name,
        r.customer_phone,
        r.customer_email,
        r.customer_address,

        s.name_en AS service_name,

        u.name AS created_by_name

    FROM quotations q

    INNER JOIN service_requests r
        ON r.id = q.request_id

    INNER JOIN services s
        ON s.id = r.service_id

    INNER JOIN users u
        ON u.id = q.created_by
`;


/* =========================================================
   FILE DETAILS
========================================================= */

function uploadDetails(file) {

    return {

        url:
            file.path,

        name:
            file.originalname

    };

}


/* =========================================================
   CREATE QUOTATION
 *
 * ONE ORIGINAL QUOTATION PER REQUEST
========================================================= */

async function createQuotation(req, res) {

    const connection =
        await pool.getConnection();

    try {

        const body =
            req.body || {};

        const requestId =
            body.request_id ||
            req.query.request_id;

        const notes =
            body.notes ??
            req.query.notes ??
            null;


        if (!requestId) {

            return res.status(400).json({

                success: false,

                message:
                    "Service request is required."

            });

        }


        if (!req.file) {

            return res.status(400).json({

                success: false,

                message:
                    "Upload the quotation PDF first."

            });

        }


        /* ================================================
           CHECK REQUEST
        ================================================= */

        const [requests] =
            await connection.query(
                `
                SELECT
                    sr.id,
                    sr.request_code,
                    sr.customer_name,
                    sr.service_id,
                    sr.status,
                    s.name_en AS service_name
                FROM service_requests sr
                LEFT JOIN services s
                    ON s.id = sr.service_id
                WHERE sr.id = ?
                LIMIT 1
                `,
                [
                    requestId
                ]
            );


        if (!requests.length) {

            return res.status(404).json({

                success: false,

                message:
                    "Service request not found."

            });

        }


        const request =
            requests[0];

        const [existingOriginals] = await connection.query(`
            SELECT
                id,
                quotation_number,
                quotation_file_url,
                approval_status,
                revision_number,
                payment_proof_url
            FROM quotations
            WHERE request_id = ?
              AND (quotation_type = 'original' OR quotation_type IS NULL)
            ORDER BY created_at DESC
            LIMIT 1
        `, [requestId]);

        if (existingOriginals.length) {
            const existing = existingOriginals[0];

            if (!["revision_required", "pending_approval"].includes(existing.approval_status)) {
                return res.status(409).json({
                    success: false,
                    message: "An original quotation already exists for this request. Open that quotation to revise it instead of creating another."
                });
            }

            const file = uploadDetails(req.file);
            const nextRevision = Number(existing.revision_number || 1) + 1;

            if (existing.quotation_file_url) {
                await connection.query(`
                    INSERT INTO quotation_revision_files (
                        id, quotation_id, revision_number, file_url, file_name, archived_by
                    ) VALUES (UUID(), ?, ?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE
                        file_url = VALUES(file_url),
                        file_name = VALUES(file_name),
                        archived_by = VALUES(archived_by),
                        archived_at = CURRENT_TIMESTAMP
                `, [
                    existing.id,
                    Number(existing.revision_number || 1),
                    existing.quotation_file_url,
                    existing.quotation_file_name || "quotation.pdf",
                    req.user.id
                ]);
            }

            await connection.query(`
                UPDATE quotations
                SET
                    quotation_file_url = ?,
                    quotation_file_name = ?,
                    notes = ?,
                    approval_status = 'pending_approval',
                    approval_remarks = NULL,
                    approved_by = NULL,
                    approved_at = NULL,
                    revision_number = ?,
                    revised_at = CURRENT_TIMESTAMP,
                    status = 'draft',
                    sent_at = NULL,
                    whatsapp_sent_at = NULL,
                    payment_proof_url = NULL,
                    payment_proof_name = NULL,
                    payment_proof_uploaded_at = NULL,
                    payment_status = 'not_received',
                    follow_up_1_sent_at = NULL,
                    follow_up_2_sent_at = NULL,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [
                file.url,
                file.name,
                notes || null,
                nextRevision,
                existing.id
            ]);

            await deleteLocalMediaIfUnreferenced(
                existing.quotation_file_url,
                connection
            ).catch(error => console.error(
                "Unable to remove replaced quotation file:",
                error.message
            ));
            await deleteLocalMediaIfUnreferenced(
                existing.payment_proof_url,
                connection
            ).catch(error => console.error(
                "Unable to remove superseded payment proof:",
                error.message
            ));

            const notification = await notifySuperAdminsOfQuotationReview({
                quotationNumber: existing.quotation_number,
                requestCode: request.request_code,
                customerName: request.customer_name,
                serviceName: request.service_name,
                revisionNumber: nextRevision
            });

            return res.status(200).json({
                success: true,
                message: quotationReviewMessage(notification, nextRevision),
                data: {
                    id: existing.id,
                    quotation_number: existing.quotation_number,
                    status: "draft",
                    approval_status: "pending_approval",
                    revision_number: nextRevision,
                    email_notification_sent: notification.sent > 0,
                    push_notification_sent: notification.pushSent > 0
                }
            });
        }


        const [revisionRows] = await connection.query(
            `SELECT COALESCE(MAX(revision_number), 0) AS latest_revision
             FROM quotations
             WHERE request_id = ?
               AND (quotation_type = 'original' OR quotation_type IS NULL)`,
            [requestId]
        );
        const nextRevision = Number(revisionRows[0]?.latest_revision || 0) + 1;

        /* The database permits one original quotation per request.
           Revisions above update that original record in place. */

        /* ================================================
           UPLOAD
        ================================================= */

        const file =
            uploadDetails(
                req.file
            );


        const id =
            crypto.randomUUID();


        const quotationNumber =
            await generateQuotationNumber(
                connection
            );


        /* ================================================
           INSERT
        ================================================= */

        await connection.query(
            `INSERT INTO quotations (
        id,
        quotation_number,
        request_id,
        quotation_type,
        notes,
        status,
        approval_status,
        approval_remarks,
        approved_by,
        approved_at,
        revision_number,
        revised_at,
        created_by,
        quotation_file_url,
        quotation_file_name
    )
    VALUES (
        ?,
        ?,
        ?,
        'original',
        ?,
        'draft',
        'pending_approval',
        NULL,
        NULL,
        NULL,
        ?,
        NULL,
        ?,
        ?,
        ?
    )`,
            [
                id,
                quotationNumber,
                requestId,
                notes || null,
                nextRevision,
                req.user.id,
                file.url,
                file.name
            ]
        );

        const notification = await notifySuperAdminsOfQuotationReview({
            quotationNumber,
            requestCode: request.request_code,
            customerName: request.customer_name,
            serviceName: request.service_name,
            revisionNumber: nextRevision
        });


        return res.status(201).json({
            success: true,
            message: quotationReviewMessage(notification, nextRevision),
            data: {
                id,
                quotation_number: quotationNumber,
                status: "draft",
                approval_status: "pending_approval",
                revision_number: nextRevision,
                email_notification_sent: notification.sent > 0,
                push_notification_sent: notification.pushSent > 0
            }
        });

    } catch (error) {

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "An original quotation already exists for this request. Reload the enquiry and revise the existing quotation."
            });
        }

        console.error(
            "Create quotation error:",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Unable to create quotation."

        });

    } finally {

        connection.release();

    }

}


/* =========================================================
   GET QUOTATION
========================================================= */

async function getQuotationById(
    req,
    res
) {

    try {

        const [rows] =
            await pool.query(
                `
                ${quotationSelect}

                WHERE q.id = ?

                LIMIT 1
                `,
                [
                    req.params.id
                ]
            );


        if (!rows.length) {

            return res.status(404).json({

                success: false,

                message:
                    "Quotation not found."

            });

        }


        return res.json({

            success: true,

            data:
                rows[0]

        });

    } catch (error) {

        console.error(
            "Get quotation error:",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Unable to retrieve quotation."

        });

    }

}


/* =========================================================
   GET ALL QUOTATIONS
========================================================= */

async function getQuotations(
    req,
    res
) {

    try {

        const [rows] =
            await pool.query(
                `
                ${quotationSelect}

                WHERE
                    q.quotation_type = 'original'
                    OR q.quotation_type IS NULL

                ORDER BY
                    q.created_at DESC
                `
            );


        const publicOrigin = String(
            process.env.PUBLIC_APP_URL || `${req.protocol}://${req.get("host")}`
        ).replace(/\/+$/, "");

        return res.json({
            success: true,
            data: rows.map(quotation => ({
                ...quotation,
                customer_quotation_url: createPublicQuotationUrl(quotation.id, publicOrigin)
            }))
        });

    } catch (error) {

        console.error(
            "Get quotations error:",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Unable to retrieve quotations."

        });

    }

}


/* =========================================================
   UPDATE QUOTATION
 *
 * Admin can replace the PDF and/or update notes.
 * The quotation number stays the same.
========================================================= */



async function updateQuotation(req, res) {

    const connection = await pool.getConnection();

    try {

        const quotationId = req.params.id;
        const notes = req.body?.notes ?? null;

        const [rows] = await connection.query(`
            SELECT
                q.id,
                q.quotation_number,
                q.request_id,
                q.quotation_type,
                q.quotation_file_url,
                q.quotation_file_name,
                q.approval_status,
                q.revision_number,
                q.created_by,
                q.payment_proof_url,
                r.request_code,
                r.customer_name,
                s.name_en AS service_name
            FROM quotations q
            INNER JOIN service_requests r
                ON r.id = q.request_id
            LEFT JOIN services s
                ON s.id = r.service_id
            WHERE q.id = ?
            LIMIT 1
        `, [quotationId]);

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: "Quotation not found."
            });
        }

        const quotation = rows[0];

        if (
            quotation.quotation_type &&
            quotation.quotation_type !== "original"
        ) {
            return res.status(400).json({
                success: false,
                message: "Only original quotations can be updated."
            });
        }

        let fileUrl = quotation.quotation_file_url;
        let fileName = quotation.quotation_file_name;
        const replacingPdf = Boolean(req.file);

        let nextRevision =
            Number(quotation.revision_number || 1);

        if (replacingPdf) {

            const file = uploadDetails(req.file);

            fileUrl = file.url;
            fileName = file.name;
            nextRevision += 1;

            if (quotation.quotation_file_url) {
                await connection.query(`
                    INSERT INTO quotation_revision_files (
                        id, quotation_id, revision_number, file_url, file_name, archived_by
                    ) VALUES (UUID(), ?, ?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE
                        file_url = VALUES(file_url),
                        file_name = VALUES(file_name),
                        archived_by = VALUES(archived_by),
                        archived_at = CURRENT_TIMESTAMP
                `, [
                    quotationId,
                    Number(quotation.revision_number || 1),
                    quotation.quotation_file_url,
                    quotation.quotation_file_name || "quotation.pdf",
                    req.user.id
                ]);
            }

            await connection.query(`
                UPDATE quotations
                SET
                    quotation_file_url = ?,
                    quotation_file_name = ?,
                    notes = ?,
                    approval_status = 'pending_approval',
                    approval_remarks = NULL,
                    approved_by = NULL,
                    approved_at = NULL,
                    revision_number = ?,
                    revised_at = CURRENT_TIMESTAMP,
                    status = 'draft',
                    sent_at = NULL,
                    whatsapp_sent_at = NULL,
                    payment_proof_url = NULL,
                    payment_proof_name = NULL,
                    payment_proof_uploaded_at = NULL,
                    payment_status = 'not_received',
                    follow_up_1_sent_at = NULL,
                    follow_up_2_sent_at = NULL,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [
                fileUrl,
                fileName,
                notes,
                nextRevision,
                quotationId
            ]);

            await deleteLocalMediaIfUnreferenced(
                quotation.quotation_file_url,
                connection
            ).catch(error => console.error("Unable to remove replaced quotation file:", error.message));
            await deleteLocalMediaIfUnreferenced(
                quotation.payment_proof_url,
                connection
            ).catch(error => console.error("Unable to remove superseded payment proof:", error.message));

            const notification = await notifySuperAdminsOfQuotationReview({
                quotationNumber: quotation.quotation_number,
                requestCode: quotation.request_code,
                customerName: quotation.customer_name,
                serviceName: quotation.service_name,
                revisionNumber: nextRevision
            });

            return res.json({
                success: true,
                message: quotationReviewMessage(notification, nextRevision),
                data: {
                    id: quotationId,
                    quotation_number: quotation.quotation_number,
                    quotation_file_url: fileUrl,
                    quotation_file_name: fileName,
                    notes,
                    approval_status: "pending_approval",
                    revision_number: nextRevision,
                    email_notification_sent: notification.sent > 0,
                    push_notification_sent: notification.pushSent > 0
                }
            });

        } else {

            await connection.query(`
                UPDATE quotations
                SET
                    notes = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [notes, quotationId]);

        }

        return res.json({
            success: true,
            message: "Quotation updated successfully.",
            data: {
                id: quotationId,
                quotation_number: quotation.quotation_number,
                quotation_file_url: fileUrl,
                quotation_file_name: fileName,
                notes,
                approval_status: quotation.approval_status,
                revision_number: quotation.revision_number,
                email_notification_sent: false
            }
        });

    } catch (error) {

        console.error("Update quotation error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update quotation."
        });

    } finally {
        connection.release();
    }
}



/* =========================================================
   DELETE QUOTATION
========================================================= */

async function deleteQuotation(
    req,
    res
) {

    const connection =
        await pool.getConnection();

    try {

        const quotationId =
            req.params.id;


        const [rows] =
            await connection.query(
                `
                SELECT
                    id,
                    quotation_number,
                    quotation_type,
                    quotation_file_url,
                    payment_proof_url
                FROM quotations
                WHERE id = ?
                LIMIT 1
                `,
                [
                    quotationId
                ]
            );


        if (!rows.length) {

            return res.status(404).json({

                success: false,

                message:
                    "Quotation not found."

            });

        }


        const quotation =
            rows[0];


        if (
            quotation.quotation_type &&
            quotation.quotation_type !== "original"
        ) {

            return res.status(400).json({

                success: false,

                message:
                    "Only original quotations can be deleted."

            });

        }


        await connection.query(
            `
            DELETE FROM quotations

            WHERE id = ?

            `,
            [
                quotationId
            ]
        );

        await Promise.all([
            deleteLocalMediaIfUnreferenced(quotation.quotation_file_url, connection),
            deleteLocalMediaIfUnreferenced(quotation.payment_proof_url, connection)
        ]).catch(error => console.error("Unable to remove deleted quotation media:", error.message));


        return res.json({

            success: true,

            message:
                `${quotation.quotation_number} deleted successfully.`

        });

    } catch (error) {

        console.error(
            "Delete quotation error:",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Unable to delete quotation."

        });

    } finally {

        connection.release();

    }

}


/* =========================================================
   SEND QUOTATION
========================================================= */

async function sendQuotation(req, res) {

    try {

        const [rows] =
            await pool.query(
                `
                SELECT
                    id,
                    quotation_number,
                    status,
                    approval_status,
                    quotation_file_url
                FROM quotations
                WHERE id = ?
                LIMIT 1
                `,
                [
                    req.params.id
                ]
            );


        if (!rows.length) {

            return res.status(404).json({

                success: false,

                message:
                    "Quotation not found."

            });

        }


        const quotation =
            rows[0];


        if (!quotation.quotation_file_url) {

            return res.status(400).json({

                success: false,

                message:
                    "This quotation does not have an uploaded file."

            });

        }


        /*
         * SUPER ADMIN APPROVAL REQUIRED
         */

        if (
            quotation.approval_status !==
            "approved"
        ) {

            return res.status(403).json({

                success: false,

                message:
                    "Quotation must be approved by Super Admin before it can be sent."

            });

        }


        await pool.query(
            `
            UPDATE quotations

            SET
                status = 'sent',
                sent_at = CASE
                    WHEN ? = 'whatsapp' THEN CURRENT_TIMESTAMP
                    ELSE COALESCE(sent_at, CURRENT_TIMESTAMP)
                END,
                whatsapp_sent_at = CASE
                    WHEN ? = 'whatsapp' THEN CURRENT_TIMESTAMP
                    ELSE whatsapp_sent_at
                END

            WHERE id = ?
            `,
            [
                req.body?.channel === "whatsapp" ? "whatsapp" : null,
                req.body?.channel === "whatsapp" ? "whatsapp" : null,
                req.params.id
            ]
        );


        return res.json({

            success: true,

            message:
                req.body?.channel === "whatsapp"
                    ? "Quotation marked as sent via WhatsApp."
                    : "Quotation marked as sent.",

            data: {

                quotation_number:
                    quotation.quotation_number,

                status:
                    "sent",

                approval_status:
                    "approved"

            }

        });

    } catch (error) {

        console.error(
            "Send quotation error:",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Unable to send quotation."

        });

    }

}

async function servePublicQuotation(req, res) {
    const tokenData = verifyPublicQuotationToken(req.params.token);
    if (!tokenData) return res.status(404).send("This quotation link is invalid or has expired.");

    try {
        const [rows] = await pool.query(
            "SELECT quotation_file_url, quotation_file_name, approval_status FROM quotations WHERE id = ? LIMIT 1",
            [tokenData.quotationId]
        );
        if (!rows.length || rows[0].approval_status !== "approved") {
            return res.status(404).send("Quotation not found.");
        }

        const reference = String(rows[0].quotation_file_url || "");
        const parsed = parseLocalReference(reference);
        if (!parsed || !parsed.key.startsWith("quotations/") || getReferenceMime(reference) !== "application/pdf") {
            return res.status(404).send("Quotation PDF not found.");
        }

        const resolved = resolveReference(reference);
        if (!resolved) return res.status(404).send("Quotation PDF not found.");
        try {
            await fs.promises.access(resolved.absolutePath, fs.constants.R_OK);
        } catch {
            return res.status(404).send("Quotation PDF is missing.");
        }

        const fileName = sanitizeDownloadName(rows[0].quotation_file_name || "SecurePro-Quotation.pdf");
        const publicPath = `${req.baseUrl}${req.path}`;
        if (req.query.file !== "1" && req.query.download !== "1") {
            const fileUrl = `${publicPath}?file=1`;
            const downloadUrl = `${publicPath}?download=1`;
            res.set({
                "Content-Type": "text/html; charset=utf-8",
                "X-Content-Type-Options": "nosniff",
                "X-Frame-Options": "SAMEORIGIN",
                "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'; base-uri 'none'; form-action 'none'",
                "Cache-Control": "private, no-store"
            });
            return res.send(renderPublicPdfPage({
                title: "Your SecurePro Quotation",
                fileName,
                fileUrl,
                downloadUrl
            }));
        }

        res.set({
            "Content-Type": "application/pdf",
            "Content-Disposition": `${req.query.download === "1" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
            "Accept-Ranges": "bytes"
        });
        return res.sendFile(resolved.absolutePath, { acceptRanges: true, dotfiles: "deny" }, error => {
            if (error && !res.headersSent) {
                console.error("Public quotation stream failed:", error.message);
                res.status(error.statusCode || 500).send("Unable to open this quotation.");
            }
        });
    } catch (error) {
        console.error("Public quotation access error:", error.message);
        return res.status(500).send("Unable to open this quotation.");
    }
}

/* =========================================================
   SEND QUOTATION BY EMAIL
========================================================= */

async function sendQuotationByEmail(
    req,
    res
) {

    try {

        const [rows] =
            await pool.query(
                `
                ${quotationSelect}

                WHERE q.id = ?

                LIMIT 1
                `,
                [
                    req.params.id
                ]
            );


        if (!rows.length) {

            return res.status(404).json({

                success: false,

                message:
                    "Quotation not found."

            });

        }


        const quotation =
            rows[0];


        if (!quotation.customer_email) {

            return res.status(400).json({

                success: false,

                message:
                    "Customer does not have an email address."

            });

        }


        if (!quotation.quotation_file_url) {

            return res.status(400).json({

                success: false,

                message:
                    "This quotation does not have an uploaded file."

            });

        }
        if (
            quotation.approval_status !==
            "approved"
        ) {

            return res.status(403).json({

                success: false,

                message:
                    "Quotation must be approved by Super Admin before it can be sent by email."

            });

        }


        await sendQuotationEmail({

            customerEmail:
                quotation.customer_email,

            customerName:
                quotation.customer_name,

            quotationNumber:
                quotation.quotation_number,

            quotationFileUrl:
                quotation.quotation_file_url,

            quotationFileAccessUrl:
                createSignedMediaUrl(
                    quotation.quotation_file_url,
                    req.user,
                    7 * 24 * 60 * 60
                ),

            quotationCustomerUrl: createPublicQuotationUrl(
                quotation.id,
                String(process.env.PUBLIC_APP_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "")
            ),

            quotationFileName:
                quotation.quotation_file_name

        });


        await pool.query(
            `
            UPDATE quotations

            SET

                status =
                    IF(
                        status = 'draft',
                        'sent',
                        status
                    ),

                sent_at =
                    COALESCE(
                        sent_at,
                        CURRENT_TIMESTAMP
                    )

            WHERE id = ?

            `,
            [
                quotation.id
            ]
        );


        return res.json({

            success: true,

            message:
                "Quotation sent by email."

        });

    } catch (error) {

        console.error(
            "Send quotation email error:",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Unable to send quotation by email."

        });

    }

}


/* =========================================================
   PAYMENT PROOF
========================================================= */

async function uploadPaymentProof(
    req,
    res
) {

    const connection =
        await pool.getConnection();

    try {

        if (!req.file) {

            return res.status(400).json({

                success: false,

                message:
                    "Upload a payment proof image or PDF."

            });

        }


        const file =
            uploadDetails(
                req.file
            );


        await connection.beginTransaction();


        const [quotationRows] =
            await connection.query(
                `
                SELECT
                    q.id,
                    q.request_id,
                    q.approval_status,
                    q.payment_proof_url,
                    q.whatsapp_sent_at,
                    s.service_code
                FROM quotations q
                INNER JOIN service_requests r ON r.id = q.request_id
                INNER JOIN services s ON s.id = r.service_id
                WHERE q.id = ?
                LIMIT 1
                `,
                [
                    req.params.id
                ]
            );


        if (!quotationRows.length) {

            await connection.rollback();

            return res.status(404).json({

                success: false,

                message:
                    "Quotation not found."

            });

        }

        if (
            quotationRows[0].approval_status !==
            "approved"
        ) {

            await connection.rollback();

            return res.status(403).json({

                success: false,

                message:
                    "Payment proof can only be uploaded after Super Admin approves the quotation."

            });

        }

        const technicianFirstServices = new Set([
            "troubleshoot_repair",
            "maintenance_service",
            "inspection"
        ]);
        if (
            !technicianFirstServices.has(quotationRows[0].service_code) &&
            !quotationRows[0].whatsapp_sent_at
        ) {
            await connection.rollback();
            return res.status(403).json({
                success: false,
                message: "Send the approved New System quotation via WhatsApp before uploading the customer's payment proof."
            });
        }

        const requestId =
            quotationRows[0].request_id;


        await connection.query(
            `
            UPDATE quotations

            SET

                payment_proof_url = ?,

                payment_proof_name = ?,

                payment_proof_uploaded_at =
                    CURRENT_TIMESTAMP,

                payment_status =
                    'proof_uploaded'

            WHERE id = ?

            `,
            [

                file.url,

                file.name,

                req.params.id

            ]
        );


        /*
         * Payment proof completes the quotation/payment gate.
         *
         * Troubleshooting & Repair is different from normal services:
         * the technician was assigned earlier for the inspection. After
         * the customer pays, keep that assignment and return the request
         * to `assigned` so the technician can continue the actual repair.
         * Do NOT move it directly to `in_progress`; the technician still
         * has to explicitly start the job.
         *
         * Normal services keep the existing behaviour: an unassigned
         * request becomes Job Pending (`pending`).
         */
        await connection.query(
            `
            UPDATE service_requests sr
            INNER JOIN services s ON s.id = sr.service_id
            SET
                sr.status = CASE
                    WHEN s.service_code = 'troubleshoot_repair'
                         AND sr.technician_id IS NOT NULL
                    THEN 'assigned'
                    WHEN sr.technician_id IS NULL
                    THEN 'pending'
                    ELSE sr.status
                END,
                sr.updated_at = NOW()
            WHERE sr.id = ?
            `,
            [requestId]
        );


        await connection.commit();

        await deleteLocalMediaIfUnreferenced(
            quotationRows[0].payment_proof_url,
            connection
        ).catch(error => console.error("Unable to remove replaced payment proof:", error.message));


        return res.json({

            success: true,

            message:
                "Payment proof uploaded successfully. The job can now continue.",

            data: {

                ...file,

                request_id:
                    requestId

            }

        });

    } catch (error) {

        await connection.rollback();

        console.error(
            "Upload payment proof error:",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Unable to upload payment proof."

        });

    } finally {

        connection.release();

    }

}


/* =========================================================
   FOLLOW-UP
 *
 * FU1 = 12 hours after quotation sent
 * FU2 = 24 hours after FU1
========================================================= */

async function recordFollowUp(
    req,
    res
) {

    try {

        const followUpNumber =
            Number(
                req.params.number
            );


        if (
            ![1, 2]
                .includes(
                    followUpNumber
                )
        ) {

            return res.status(400).json({

                success: false,

                message:
                    "Invalid follow-up number."

            });

        }


        const [rows] =
            await pool.query(
                `
                SELECT

                    id,

                    sent_at,

                    follow_up_1_sent_at,

                    follow_up_2_sent_at

                FROM quotations

                WHERE id = ?

                LIMIT 1
                `,
                [
                    req.params.id
                ]
            );


        if (!rows.length) {

            return res.status(404).json({

                success: false,

                message:
                    "Quotation not found."

            });

        }


        const quotation =
            rows[0];


        if (!quotation.sent_at) {

            return res.status(400).json({

                success: false,

                message:
                    "Mark the quotation as sent before sending a follow-up."

            });

        }


        const field =
            followUpNumber === 1
                ? "follow_up_1_sent_at"
                : "follow_up_2_sent_at";


        if (quotation[field]) {

            return res.status(400).json({

                success: false,

                message:
                    `Follow-up ${followUpNumber} has already been recorded.`

            });

        }


        let dueAt;


        if (
            followUpNumber === 1
        ) {

            dueAt =
                new Date(
                    new Date(
                        quotation.sent_at
                    ).getTime()
                    +
                    (
                        12 *
                        60 *
                        60 *
                        1000
                    )
                );

        } else {

            if (
                !quotation.follow_up_1_sent_at
            ) {

                return res.status(400).json({

                    success: false,

                    message:
                        "Follow-up 1 must be sent before Follow-up 2."

                });

            }


            dueAt =
                new Date(
                    new Date(
                        quotation.follow_up_1_sent_at
                    ).getTime()
                    +
                    (
                        24 *
                        60 *
                        60 *
                        1000
                    )
                );

        }


        const now =
            new Date();


        if (
            now < dueAt
        ) {

            const remainingMs =
                dueAt.getTime() -
                now.getTime();


            const remainingHours =
                Math.floor(
                    remainingMs /
                    (
                        1000 *
                        60 *
                        60
                    )
                );


            const remainingMinutes =
                Math.floor(
                    (
                        remainingMs %
                        (
                            1000 *
                            60 *
                            60
                        )
                    ) /
                    (
                        1000 *
                        60
                    )
                );


            return res.status(400).json({

                success: false,

                message:
                    `Follow-up ${followUpNumber} is not available yet. ` +
                    `It will be available on ${dueAt.toLocaleString("en-MY")}. ` +
                    `Time remaining: ${remainingHours} hour(s) ${remainingMinutes} minute(s).`,

                data: {

                    due_at:
                        dueAt.toISOString(),

                    remaining_hours:
                        remainingHours,

                    remaining_minutes:
                        remainingMinutes

                }

            });

        }


        await pool.query(
            `
            UPDATE quotations

            SET
                ${field} =
                    CURRENT_TIMESTAMP

            WHERE id = ?

            `,
            [
                quotation.id
            ]
        );


        return res.json({

            success: true,

            message:
                `Follow-up ${followUpNumber} recorded.`

        });

    } catch (error) {

        console.error(
            "Record follow-up error:",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Unable to record follow-up."

        });

    }

}


/* =========================================================
   UPLOAD / REPLACE FINAL QUOTATION
 *
 * POST /api/quotations/:requestId/final-quotation
========================================================= */

async function uploadFinalQuotation(req, res) {

    const connection =
        await pool.getConnection();

    try {

        const requestId = req.params.requestId;

        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Upload the final quotation PDF first."
            });
        }

        const [requests] =
            await connection.query(
                `
                SELECT id, status
                FROM service_requests
                WHERE id = ?
                LIMIT 1
                `,
                [requestId]
            );

        if (!requests.length) {
            return res.status(404).json({
                success: false,
                message: "Service request not found."
            });
        }

        if (requests[0].status !== "completed") {
            return res.status(400).json({
                success: false,
                message: "Final quotation can only be uploaded after the request is completed."
            });
        }

        const file = uploadDetails(req.file);

        const [existing] =
            await connection.query(
                `
                SELECT id, quotation_number, quotation_file_url
                FROM quotations
                WHERE request_id = ?
                  AND quotation_type = 'final'
                ORDER BY created_at DESC
                LIMIT 1
                `,
                [requestId]
            );

        if (existing.length) {

            await connection.query(
                `
                UPDATE quotations
                SET quotation_file_url = ?,
                    quotation_file_name = ?,
                    status = 'sent',
                    sent_at = COALESCE(sent_at, CURRENT_TIMESTAMP),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                `,
                [file.url, file.name, existing[0].id]
            );

            await deleteLocalMediaIfUnreferenced(
                existing[0].quotation_file_url,
                connection
            ).catch(error => console.error("Unable to remove replaced final quotation:", error.message));

            return res.json({
                success: true,
                message: "Final quotation replaced successfully.",
                data: {
                    id: existing[0].id,
                    quotation_number: existing[0].quotation_number,
                    quotation_type: "final",
                    quotation_file_url: file.url,
                    quotation_file_name: file.name,
                    status: "sent"
                }
            });
        }

        const quotationNumber =
            await generateFinalQuotationNumber(connection);

        const id = crypto.randomUUID();

        await connection.query(
            `
            INSERT INTO quotations (
                id,
                quotation_number,
                quotation_type,
                request_id,
                notes,
                status,
                created_by,
                quotation_file_url,
                quotation_file_name,
                sent_at
            )
            VALUES (?, ?, 'final', ?, NULL, 'sent', ?, ?, ?, CURRENT_TIMESTAMP)
            `,
            [
                id,
                quotationNumber,
                requestId,
                req.user.id,
                file.url,
                file.name
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Final quotation uploaded successfully.",
            data: {
                id,
                quotation_number: quotationNumber,
                quotation_type: "final",
                quotation_file_url: file.url,
                quotation_file_name: file.name,
                status: "sent"
            }
        });

    } catch (error) {

        console.error("Upload final quotation error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to upload final quotation."
        });

    } finally {
        connection.release();
    }

}


/* =========================================================
   GET QUOTATIONS BY REQUEST
 *
 * Useful for Request Details.
========================================================= */

async function getQuotationsByRequest(
    req,
    res
) {

    try {

        const [rows] =
            await pool.query(
                `
                ${quotationSelect}

                WHERE
                    q.request_id = ?

                    AND (
                        q.quotation_type = 'original'
                        OR q.quotation_type IS NULL
                    )

                ORDER BY
                    q.created_at DESC
                `,
                [
                    req.params.requestId
                ]
            );


        return res.json({

            success: true,

            data:
                rows

        });

    } catch (error) {

        console.error(
            "Get quotations by request error:",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Unable to retrieve quotations."

        });

    }

}


/* =========================================================
   EXPORTS
========================================================= */

module.exports = {

    createQuotation,

    getQuotationById,

    getQuotations,

    getQuotationsByRequest,

    updateQuotation,

    sendQuotation,

    servePublicQuotation,

    sendQuotationByEmail,

    uploadPaymentProof,

    recordFollowUp,

    uploadFinalQuotation,

    deleteQuotation

};
