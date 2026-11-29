const fs = require("fs");
const pool = require("../config/db");
const {
    resolveReference,
    verifySignedMediaUrl,
    getReferenceMime,
    sanitizeDownloadName,
    parseLocalReference,
    deleteLocalMediaFile
} = require("./mediaStorage");

async function findMediaReferences(reference, database = pool) {
    const [rows] = await database.query(
        `
        SELECT
            CAST(request_id AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS request_id,
            CAST(file_name AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS file_name,
            CAST('customer_photo' AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS media_kind
        FROM customer_photos WHERE file_path COLLATE utf8mb4_0900_ai_ci = ?
        UNION ALL
        SELECT
            CAST(request_id AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS request_id,
            CAST(file_name AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS file_name,
            CAST('service_report_media' AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS media_kind
        FROM service_report_media WHERE file_path COLLATE utf8mb4_0900_ai_ci = ?
        UNION ALL
        SELECT
            CAST(tr.request_id AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS request_id,
            CAST(tp.file_name AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS file_name,
            CAST('technician_photo' AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS media_kind
        FROM technician_photos tp
        INNER JOIN technician_reports tr
            ON tr.id COLLATE utf8mb4_unicode_ci = tp.report_id COLLATE utf8mb4_unicode_ci
        WHERE tp.file_path COLLATE utf8mb4_0900_ai_ci = ?
        UNION ALL
        SELECT
            CAST(request_id AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS request_id,
            CAST(NULL AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS file_name,
            CAST('service_report' AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS media_kind
        FROM service_reports WHERE report_file_path COLLATE utf8mb4_0900_ai_ci = ?
        UNION ALL
        SELECT
            CAST(request_id AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS request_id,
            CAST(quotation_file_name AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS file_name,
            CAST('quotation' AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS media_kind
        FROM quotations WHERE quotation_file_url COLLATE utf8mb4_0900_ai_ci = ?
        UNION ALL
        SELECT
            CAST(q.request_id AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS request_id,
            CAST(versions.file_name AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS file_name,
            CAST('quotation_revision' AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS media_kind
        FROM quotation_revision_files versions
        INNER JOIN quotations q
            ON q.id COLLATE utf8mb4_unicode_ci = versions.quotation_id COLLATE utf8mb4_unicode_ci
        WHERE versions.file_url COLLATE utf8mb4_0900_ai_ci = ?
        UNION ALL
        SELECT
            CAST(request_id AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS request_id,
            CAST(payment_proof_name AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS file_name,
            CAST('quotation_payment' AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS media_kind
        FROM quotations WHERE payment_proof_url COLLATE utf8mb4_0900_ai_ci = ?
        UNION ALL
        SELECT
            CAST(request_id AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS request_id,
            CAST(invoice_file_name AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS file_name,
            CAST('invoice' AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS media_kind
        FROM invoices WHERE invoice_file_url COLLATE utf8mb4_0900_ai_ci = ?
        UNION ALL
        SELECT
            CAST(i.request_id AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS request_id,
            CAST(ip.payment_proof_name AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS file_name,
            CAST('invoice_payment' AS CHAR CHARACTER SET utf8mb4) COLLATE utf8mb4_unicode_ci AS media_kind
        FROM invoice_payments ip
        INNER JOIN invoices i
            ON i.id COLLATE utf8mb4_unicode_ci = ip.invoice_id COLLATE utf8mb4_unicode_ci
        WHERE ip.payment_proof_url COLLATE utf8mb4_0900_ai_ci = ?
        `,
        Array(9).fill(reference)
    );

    return rows;
}

async function deleteLocalMediaIfUnreferenced(reference, database = pool) {
    if (!parseLocalReference(reference)) return false;
    const remainingReferences = await findMediaReferences(reference, database);
    if (remainingReferences.length) return false;
    return deleteLocalMediaFile(reference);
}

async function canReadMedia(user, mediaRows) {
    if (!user || !mediaRows.length) return false;
    if (user.role === "admin" || user.role === "super_admin") return true;
    if (user.role === "customer") {
        return mediaRows.some(media =>
            media.media_kind === "customer_photo" && String(media.request_id) === String(user.id)
        );
    }
    if (user.role !== "technician") return false;

    for (const media of mediaRows) {
        if (!["customer_photo", "service_report_media", "technician_photo", "service_report"].includes(media.media_kind)) {
            continue;
        }

        const [assigned] = await pool.query(
            "SELECT id FROM service_requests WHERE id = ? AND technician_id = ? LIMIT 1",
            [media.request_id, user.id]
        );
        if (assigned.length) return true;
    }

    return false;
}

async function streamAuthorizedMedia(req, res) {
    const reference = String(req.query.ref || "");

    const user = verifySignedMediaUrl(
        reference,
        req.query.exp,
        req.query.sub,
        req.query.role,
        req.query.sig
    );
    if (!user) {
        return res.status(403).json({ success: false, message: "Media link is invalid or expired." });
    }

    const resolved = resolveReference(reference);
    if (!resolved) {
        return res.status(404).json({ success: false, message: "Media file was not found." });
    }

    let mediaRows;
    try {
        mediaRows = await findMediaReferences(reference);
    } catch (error) {
        console.error("Media record lookup failed:", error.message);
        return res.status(500).json({ success: false, message: "Unable to verify media access." });
    }

    if (!await canReadMedia(user, mediaRows)) {
        return res.status(403).json({ success: false, message: "You are not allowed to view this media." });
    }

    try {
        await fs.promises.access(resolved.absolutePath, fs.constants.R_OK);
    } catch {
        return res.status(404).json({ success: false, message: "Media file is missing from storage." });
    }

    const fileName = sanitizeDownloadName(
        mediaRows.find(row => row.file_name)?.file_name ||
        resolved.absolutePath.split(/[\\/]/).pop()
    );

    res.set({
        "Content-Type": getReferenceMime(reference),
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Accept-Ranges": "bytes"
    });

    return res.sendFile(resolved.absolutePath, {
        acceptRanges: true,
        dotfiles: "deny"
    }, error => {
        if (error && !res.headersSent) {
            console.error("Media stream failed:", error.message);
            res.status(error.statusCode || 500).json({
                success: false,
                message: "Unable to load media file."
            });
        }
    });
}

module.exports = {
    streamAuthorizedMedia,
    deleteLocalMediaIfUnreferenced,
    canReadMedia
};
