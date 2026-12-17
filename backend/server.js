const express = require("express");
const cors = require("cors");
const path = require("path");
const dotenv = require("dotenv");
const rateLimit = require("express-rate-limit");
const { decorateMediaReferences } = require("./services/mediaStorage");
const { streamAuthorizedMedia } = require("./services/mediaAccess");

// ======================================================
// LOAD ENVIRONMENT VARIABLES
// ======================================================

dotenv.config();

// ======================================================
// LOAD ROUTES AFTER ENVIRONMENT VARIABLES
// ======================================================

const quotationRoutes =
    require("./routes/quotationRoutes");

const invoiceRoutes =
    require("./routes/invoiceRoutes");

const app = express();

// Replace private local-storage references in authenticated JSON responses
// with short-lived, role-scoped media links. Existing Cloudinary URLs pass
// through unchanged during the transition.
app.use((req, res, next) => {
    const sendJson = res.json.bind(res);
    res.json = payload => {
        try {
            const mediaOrigin = process.env.PUBLIC_APP_URL || `${req.protocol}://${req.get("host")}`;
            return sendJson(decorateMediaReferences(payload, req.user, mediaOrigin));
        } catch (error) {
            console.error("Unable to sign media links:", error.message);
            return sendJson(payload);
        }
    };
    next();
});

// Render runs behind a reverse proxy. Trust the first proxy so
// rate limiting uses the real client IP without trusting arbitrary proxies.
app.set("trust proxy", 1);

// Render automatically provides PORT.
// Docker/local development uses 5000.
// Your current local backend uses 5001.
const PORT = process.env.PORT || 5001;

// ======================================================
// DATABASE
// ======================================================

const pool = require("./config/db");
const { queueStalePendingCancellations } = require("./services/pendingCancellationReviewService");

// ======================================================
// ROUTES
// ======================================================

const serviceRoutes =
    require("./routes/serviceRoutes");

const requestRoutes =
    require("./routes/requestRoutes");

const authRoutes =
    require("./routes/authRoutes");

const adminRoutes =
    require("./routes/adminRoutes");

const technicianRoutes =
    require("./routes/technicianRoutes");

const superAdminRoutes =
    require("./routes/superAdminRoutes");

const superAdminQuotationRoutes =
    require("./routes/superAdminQuotationRoutes");

    const referralRoutes =
    require("./routes/referralRoutes");
// ======================================================
// CORS
// ======================================================

// Local frontend
// Render frontend
// Existing SecurePro frontend
const allowedOrigins = [
    // Local development
    "http://localhost:5500",
    "http://127.0.0.1:5500",
    "http://localhost:5501",
    "http://127.0.0.1:5501",
    "http://localhost:5001",

    // Existing Render deployment
    "https://securepro-service-system-1.onrender.com",
    "https://securepro-service-system.onrender.com",

    // Production
   "https://sopro.my",
"https://www.sopro.my"
];

app.use(
    cors({
        origin: function (origin, callback) {

            // Allow requests without an Origin
            // such as Postman or server-to-server requests.
            if (!origin) {
                return callback(null, true);
            }

            if (allowedOrigins.includes(origin)) {
                return callback(null, true);
            }

            console.warn(
                `CORS blocked origin: ${origin}`
            );

            return callback(
                new Error("Not allowed by CORS")
            );
        },

        methods: [
            "GET",
            "POST",
            "PUT",
            "PATCH",
            "DELETE",
            "OPTIONS"
        ],

        allowedHeaders: [
            "Content-Type",
            "Authorization"
        ],

        credentials: true
    })
);


// ======================================================
// BODY PARSERS
// ======================================================

app.use(
    express.json({
        limit: "1mb"
    })
);

app.use(
    express.urlencoded({
        extended: true,
        limit: "1mb"
    })
);

// ======================================================
// FRONTEND STATIC FILES
// ======================================================

const frontendRoot = path.join(__dirname, "..");

app.use(
    "/css",
    express.static(path.join(frontendRoot, "css"))
);

app.use(
    "/js",
    express.static(path.join(frontendRoot, "js"))
);

app.use(
    "/assets",
    express.static(path.join(frontendRoot, "assets"))
);

app.use(
    "/admin",
    express.static(path.join(frontendRoot, "admin"))
);

app.use(
    "/technician",
    express.static(path.join(frontendRoot, "technician"))
);

app.use(
    "/super-admin",
    express.static(path.join(frontendRoot, "super-admin"))
);

app.use(
    "/pages",
    express.static(path.join(frontendRoot, "pages"))
);

// ======================================================
// SCHEDULE ROUTES
// ======================================================
const scheduleRoutes =
    require("./routes/scheduleRoutes");

app.use(
    "/api/schedules",
    scheduleRoutes
);


// ======================================================
// SUPER ADMIN QUOTATION ROUTES
// ======================================================

app.use(
    "/api/super-admin/quotations",
    superAdminQuotationRoutes
);

// ======================================================
// LOGIN RATE LIMITER
// ======================================================

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,

    max: 10,

    standardHeaders: true,

    legacyHeaders: false,

    message: {
        success: false,
        message:
            "Too many login attempts. Please try again later."
    }
});





    
// ======================================================
// SERVICE ROUTES
// ======================================================

app.use(
    "/api/services",
    serviceRoutes
);

// ======================================================
// PUBLIC SERVICE REQUEST RATE LIMITER
// ======================================================
// Customer requests are intentionally public, but they can
// also trigger database writes and private media uploads.
const requestLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        message:
            "Too many service requests from this network. Please try again later."
    }
});

app.use(
    "/api/requests",
    requestLimiter,
    requestRoutes
);

// ======================================================
// AUTHENTICATION ROUTES
// ======================================================

// Rate limit ONLY the login endpoint
app.use(
    "/api/auth/login",
    loginLimiter
);

app.use(
    "/api/auth",
    authRoutes
);

// ======================================================
// ADMIN ROUTES
// ======================================================

app.use(
    "/api/admin",
    adminRoutes
);

// ======================================================
// QUOTATION ROUTES
// ======================================================

app.use(
    "/api/quotations",
    quotationRoutes
);

// ======================================================
// REFERRAL ROUTES
// ======================================================

app.use(
    "/api/referrals",
    referralRoutes
);

// ======================================================
// INVOICE ROUTES
// ======================================================
app.use(
    "/api/invoices",
    invoiceRoutes
);

// ======================================================
// TECHNICIAN ROUTES
// ======================================================

app.use(
    "/api/technician",
    technicianRoutes
);

// ======================================================
// Public page counts have a separate quota from service requests.
app.post("/api/visitor-activity", rateLimit({windowMs:60000, max:120}), require("./controllers/visitorActivity").record);

// SUPER ADMIN MONITORING ROUTES
// ======================================================

app.use(
    "/api/super-admin",
    superAdminRoutes
);

// ======================================================
// HEALTH CHECK
// ======================================================

app.get(
    "/api/health",
    async (req, res) => {

        let connection;

        try {

            connection =
                await pool.getConnection();

            await connection.query(
                "SELECT 1"
            );

            res.json({
                success: true,
                message:
                    "SecurePro API is running",
                database:
                    "connected"
            });

        } catch (error) {

            console.error(
                "Database connection error:",
                error
            );

            res.status(500).json({
                success: false,
                message:
                    "SecurePro API is running, but database connection failed."
            });

        } finally {

            if (connection) {
                connection.release();
            }

        }
    }
);

// Private media is accessed using a short-lived signature issued only after
// an authenticated API response has passed its existing role checks.
app.get("/api/media/file", streamAuthorizedMedia);

// ======================================================
// ROOT ROUTE
// ======================================================

// ======================================================
// FRONTEND ROOT
// ======================================================

app.get("/", (req, res) => {
    res.sendFile(
        path.join(__dirname, "..", "index.html")
    );
});

// Firebase requires the messaging worker to be available at the domain root.
app.get("/firebase-messaging-sw.js", (req, res) => {
    res.set("Service-Worker-Allowed", "/");
    res.type("application/javascript").sendFile(
        path.join(__dirname, "..", "firebase-messaging-sw.js")
    );
});

// ======================================================
// 404 HANDLER
// ======================================================

app.use(
    (req, res) => {

        res.status(404).json({
            success: false,
            message:
                "API endpoint not found."
        });

    }
);

// ======================================================
// GLOBAL ERROR HANDLER
// ======================================================

app.use(
    (err, req, res, next) => {

        if (res.headersSent) {
            return next(err);
        }

        const uploadMessages = {
            LIMIT_FILE_SIZE: "The selected file is too large. Choose a smaller file and try again.",
            LIMIT_FILE_COUNT: "Too many files were selected for this upload.",
            LIMIT_UNEXPECTED_FILE: "The upload included an unexpected file field.",
            LIMIT_PART_COUNT: "The upload contains too many form fields."
        };
        const storageUnavailable = ["ENOSPC", "EACCES", "EPERM", "EROFS", "EIO"].includes(err.code);
        const isMultipart = req.is("multipart/form-data");
        const isMulterError = err.name === "MulterError";
        const isUploadValidationError = isMultipart && /upload|file type|extension|signature|only .* allowed/i.test(err.message || "");

        if (uploadMessages[err.code] || storageUnavailable || isMulterError || isUploadValidationError) {
            const status = storageUnavailable ? 503 : 400;
            const message = storageUnavailable
                ? "Local upload storage is unavailable. Check the storage path, permissions, and free disk space."
                : uploadMessages[err.code] || err.message || "Upload failed. Check the file type and size, then try again.";

            console.warn("Upload request failed:", {
                code: err.code || err.name,
                message: err.message
            });

            return res.status(status).json({ success: false, message });
        }

        console.error(
            "Unhandled server error:",
            {
                method: req.method,
                url: req.originalUrl,
                message: err.message,
                stack: err.stack
            }
        );

        res.status(
            err.status || 500
        ).json({
            success: false,
            message:
                "An unexpected server error occurred."
        });

    }
);

// ======================================================
// START SERVER
// ======================================================

const server =
    app.listen(
        PORT,
        "0.0.0.0",
        () => {

            console.log(
                "=========================================="
            );

            console.log(
                " SecurePro Backend"
            );

            console.log(
                "=========================================="
            );

            console.log(
                `Server running on port ${PORT}`
            );

            console.log(
                `Health: http://localhost:${PORT}/api/health`
            );

            console.log(
                "=========================================="
            );

        }
    );

// Queue requests for Admin cancellation review after 30 days pending.
// The scheduler never cancels a service request directly. Recheck hourly.
let pendingCancellationQueueInProgress = false;
const runPendingCancellationQueue = async () => {
    if (pendingCancellationQueueInProgress) return;
    pendingCancellationQueueInProgress = true;
    try {
        const queuedCount = await queueStalePendingCancellations();
        if (queuedCount > 0) {
            console.log(`Queued ${queuedCount} pending request(s) for cancellation review.`);
        }
    } catch (error) {
        console.error("Pending cancellation review queue failed:", error.message);
    } finally {
        pendingCancellationQueueInProgress = false;
    }
};

const pendingCancellationQueueStartupTimer = setTimeout(runPendingCancellationQueue, 15000);
pendingCancellationQueueStartupTimer.unref();
const pendingCancellationQueueInterval = setInterval(runPendingCancellationQueue, 60 * 60 * 1000);
pendingCancellationQueueInterval.unref();

// ======================================================
// GRACEFUL SHUTDOWN
// ======================================================

async function shutdown(signal) {

    console.log(`\nReceived ${signal}. Shutting down SecurePro...`);

    clearTimeout(pendingCancellationQueueStartupTimer);
    clearInterval(pendingCancellationQueueInterval);

    server.close(async () => {

        try {
            await pool.end();
            console.log("Database pool closed.");
            process.exit(0);
        } catch (error) {
            console.error("Error while closing database pool:", error);
            process.exit(1);
        }

    });

    setTimeout(() => {
        console.error("Forced shutdown after timeout.");
        process.exit(1);
    }, 10000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

// ======================================================
// SERVER ERROR
// ======================================================

server.on(
    "error",
    error => {

        console.error(
            "SERVER ERROR:",
            error
        );

    }
);
