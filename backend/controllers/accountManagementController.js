const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const pool = require("../config/db");

const MANAGED_ROLES = new Set(["admin", "technician"]);
const ALLOWED_STATUSES = new Set(["active", "inactive"]);

function temporaryPassword() {
    return crypto.randomBytes(24).toString("base64url");
}

function cleanName(value) {
    return String(value || "").trim().replace(/\s+/g, " ");
}

function cleanEmail(value) {
    return String(value || "").trim().toLowerCase();
}

function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 190;
}

async function listAccounts(req, res) {
    try {
        const [accounts] = await pool.query(
            `SELECT id, name, email, role, status, must_change_password
             FROM users
             WHERE role IN ('admin', 'technician') OR BINARY id = BINARY ?
             ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END, role, name`,
            [req.user.id]
        );
        return res.json({
            success: true,
            data: accounts.map(account => ({
                ...account,
                must_change_password: Boolean(account.must_change_password),
                is_self: String(account.id) === String(req.user.id)
            }))
        });
    } catch (error) {
        console.error("List account management users error:", error.code || error.message);
        const migrationMissing = ["ER_BAD_FIELD_ERROR"].includes(error.code);
        return res.status(migrationMissing ? 503 : 500).json({
            success: false,
            message: migrationMissing
                ? "Account security database setup is incomplete. Apply the account security migration and restart the API."
                : "Unable to load accounts."
        });
    }
}

async function createAccount(req, res) {
    const name = cleanName(req.body?.name);
    const email = cleanEmail(req.body?.email);
    const role = String(req.body?.role || "").trim().toLowerCase();
    if (name.length < 2 || name.length > 120) {
        return res.status(400).json({ success: false, message: "Enter a name between 2 and 120 characters." });
    }
    if (!validEmail(email)) {
        return res.status(400).json({ success: false, message: "Enter a valid email address. It will be used as the login username." });
    }
    if (!MANAGED_ROLES.has(role)) {
        return res.status(400).json({ success: false, message: "Only Admin and Technician accounts can be created here." });
    }

    const password = temporaryPassword();
    try {
        const [existing] = await pool.query(`SELECT id FROM users WHERE email = ? LIMIT 1`, [email]);
        if (existing.length) {
            return res.status(409).json({ success: false, message: "An account already uses that email address." });
        }
        const passwordHash = await bcrypt.hash(password, 12);
        await pool.query(
            `INSERT INTO users (id, name, email, password, role, status, auth_version, must_change_password)
             VALUES (?, ?, ?, ?, ?, 'active', 0, 1)`,
            [crypto.randomUUID(), name, email, passwordHash, role]
        );
        const [createdRows] = await pool.query(
            `SELECT id, name, email, role, status, must_change_password
             FROM users WHERE email = ? LIMIT 1`,
            [email]
        );
        return res.status(201).json({
            success: true,
            message: "Account created. Share the temporary password securely; the user must replace it at first sign-in.",
            data: {
                account: { ...createdRows[0], must_change_password: true, is_self: false },
                temporary_password: password
            }
        });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({ success: false, message: "An account already uses that email address." });
        }
        console.error("Create account error:", error.code || error.message);
        return res.status(500).json({ success: false, message: "Unable to create the account." });
    }
}

async function updateAccount(req, res) {
    const name = cleanName(req.body?.name);
    const email = cleanEmail(req.body?.email);
    const isSelf = String(req.params.id) === String(req.user.id);
    const requestedRole = String(req.body?.role || "").trim().toLowerCase();
    const requestedStatus = String(req.body?.status || "").trim().toLowerCase();

    if (name.length < 2 || name.length > 120 || !validEmail(email)) {
        return res.status(400).json({ success: false, message: "Enter a valid name and login email address." });
    }
    if (!isSelf && !MANAGED_ROLES.has(requestedRole)) {
        return res.status(400).json({ success: false, message: "Accounts cannot be promoted to Super Admin here." });
    }
    if (!isSelf && !ALLOWED_STATUSES.has(requestedStatus)) {
        return res.status(400).json({ success: false, message: "Choose Active or Inactive for the account status." });
    }

    try {
        const [emailOwners] = await pool.query(
            `SELECT id FROM users WHERE email = ? AND BINARY id <> BINARY ? LIMIT 1`,
            [email, req.params.id]
        );
        if (emailOwners.length) {
            return res.status(409).json({ success: false, message: "An account already uses that email address." });
        }
        const [targets] = await pool.query(
            `SELECT id, role FROM users WHERE BINARY id = BINARY ? LIMIT 1`,
            [req.params.id]
        );
        if (!targets.length || (!isSelf && !MANAGED_ROLES.has(targets[0].role)) || (isSelf && targets[0].role !== "super_admin")) {
            return res.status(404).json({ success: false, message: "Account not found or cannot be managed here." });
        }

        if (isSelf) {
            await pool.query(`UPDATE users SET name = ?, email = ?, auth_version = auth_version + 1 WHERE BINARY id = BINARY ?`, [name, email, req.params.id]);
        } else {
            await pool.query(`UPDATE users SET name = ?, email = ?, role = ?, status = ?, auth_version = auth_version + 1 WHERE BINARY id = BINARY ?`,
                [name, email, requestedRole, requestedStatus, req.params.id]);
        }
        const [updated] = await pool.query(
            `SELECT id, name, email, role, status, must_change_password FROM users WHERE BINARY id = BINARY ? LIMIT 1`,
            [req.params.id]
        );
        return res.json({
            success: true,
            message: "Account details were updated and existing sessions were signed out.",
            data: { ...updated[0], must_change_password: Boolean(updated[0].must_change_password), is_self: isSelf }
        });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({ success: false, message: "An account already uses that email address." });
        }
        console.error("Update account error:", error.code || error.message);
        return res.status(500).json({ success: false, message: "Unable to update this account." });
    }
}

async function resetAccountPassword(req, res) {
    const password = temporaryPassword();
    try {
        const isSelf = String(req.params.id) === String(req.user.id);
        const [targets] = await pool.query(`SELECT id, role FROM users WHERE BINARY id = BINARY ? LIMIT 1`, [req.params.id]);
        if (!targets.length || (!isSelf && !MANAGED_ROLES.has(targets[0].role)) || (isSelf && targets[0].role !== "super_admin")) {
            return res.status(404).json({ success: false, message: "Account not found or cannot be managed here." });
        }
        const passwordHash = await bcrypt.hash(password, 12);
        await pool.query(
            `UPDATE users SET password = ?, must_change_password = 1, auth_version = auth_version + 1 WHERE BINARY id = BINARY ?`,
            [passwordHash, req.params.id]
        );
        return res.json({
            success: true,
            message: "Password reset. This temporary password is shown once, and all existing sessions have been signed out.",
            data: { temporary_password: password, is_self: isSelf }
        });
    } catch (error) {
        console.error("Reset account password error:", error.code || error.message);
        return res.status(500).json({ success: false, message: "Unable to reset this account password." });
    }
}

module.exports = { listAccounts, createAccount, updateAccount, resetAccountPassword };
