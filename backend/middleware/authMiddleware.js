const jwt = require("jsonwebtoken");
const pool = require("../config/db");


// ======================================================
// JWT SECRET
// ======================================================

if (!process.env.JWT_SECRET) {
    throw new Error(
        "JWT_SECRET environment variable is not configured."
    );
}

const JWT_SECRET =
    process.env.JWT_SECRET;


// ======================================================
// AUTHENTICATION MIDDLEWARE
// ======================================================

async function authMiddleware(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
        return res.status(401).json({ success: false, message: "Authentication required." });
    }

    const parts = authHeader.split(" ");
    if (parts.length !== 2 || parts[0] !== "Bearer") {
        return res.status(401).json({ success: false, message: "Invalid authorization format." });
    }

    let decoded;
    try {
        decoded = jwt.verify(parts[1], JWT_SECRET);
    } catch (error) {
        return res.status(401).json({ success: false, message: "Invalid or expired authentication token." });
    }

    try {
        const [users] = await pool.query(
            `SELECT id, role, status, auth_version, must_change_password
             FROM users WHERE BINARY id = BINARY ? LIMIT 1`,
            [decoded.id]
        );
        const account = users[0];
        if (!account || account.status !== "active") {
            return res.status(401).json({ success: false, message: "This account is inactive or no longer available." });
        }
        if (Number(decoded.auth_version || 0) !== Number(account.auth_version || 0)) {
            return res.status(401).json({ success: false, message: "This session was revoked. Please sign in again." });
        }

        req.user = {
            ...decoded,
            role: account.role,
            auth_version: Number(account.auth_version || 0),
            must_change_password: Boolean(account.must_change_password)
        };
        if (req.user.must_change_password && req.path !== "/change-password") {
            return res.status(403).json({
                success: false,
                code: "PASSWORD_CHANGE_REQUIRED",
                message: "Change your temporary password before using the staff portal."
            });
        }
        return next();
    } catch (error) {
        console.error("Authentication account check error:", error.code || error.message);
        return res.status(503).json({ success: false, message: "Unable to verify your account. Please try again shortly." });
    }
}


// ======================================================
// ADMIN AUTHORIZATION
// ======================================================

function requireAdmin(req, res, next) {

    if (!req.user) {

        return res.status(401).json({
            success: false,
            message: "Authentication required."
        });

    }


    if (
        req.user.role !== "admin"
    ) {

        return res.status(403).json({
            success: false,
            message:
                "Administrator access required."
        });

    }


    next();

}



// ======================================================
// SUPER ADMIN AUTHORIZATION
// Super Admin monitoring remains read-only; account access is managed only by
// the dedicated account-management endpoints.
// ======================================================

function requireSuperAdmin(req, res, next) {

    if (!req.user) {
        return res.status(401).json({
            success: false,
            message: "Authentication required."
        });
    }

    if (req.user.role !== "super_admin") {
        return res.status(403).json({
            success: false,
            message: "Super administrator access required."
        });
    }

    next();
}

// ======================================================
// TECHNICIAN AUTHORIZATION
// ======================================================

function requireTechnician(req, res, next) {

    if (!req.user) {

        return res.status(401).json({
            success: false,
            message: "Authentication required."
        });

    }


    if (
        req.user.role !== "technician"
    ) {

        return res.status(403).json({
            success: false,
            message:
                "Technician access required."
        });

    }


    next();

}


// ======================================================
// EXPORT
// ======================================================

module.exports =
    authMiddleware;

module.exports.requireAdmin =
    requireAdmin;

module.exports.requireTechnician =
    requireTechnician;

module.exports.requireSuperAdmin =
    requireSuperAdmin;
