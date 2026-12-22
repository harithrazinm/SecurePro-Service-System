const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const pool = require("../config/db");


// ======================================================
// JWT SECURITY
// ======================================================

if (!process.env.JWT_SECRET) {
    throw new Error(
        "JWT_SECRET environment variable is not configured."
    );
}

const JWT_SECRET = process.env.JWT_SECRET;


// ======================================================
// LOGIN
// ======================================================

async function login(req, res) {

    try {

        const {
            email,
            password
        } = req.body;


        // ==============================================
        // VALIDATE INPUT
        // ==============================================

        if (!email || !password) {

            return res.status(400).json({

                success: false,

                message:
                    "Email and password are required."

            });

        }


        const normalizedEmail =
            email
                .trim()
                .toLowerCase();


        // ==============================================
        // FIND USER
        // ==============================================

        const [users] =
            await pool.query(
                `
                SELECT
                    id,
                    name,
                    email,
                    password,
                    role,
                    status,
                    auth_version,
                    must_change_password
                FROM users
                WHERE email = ?
                LIMIT 1
                `,
                [
                    normalizedEmail
                ]
            );


        // ==============================================
        // USER NOT FOUND
        // ==============================================

        if (
            users.length === 0
        ) {

            return res.status(401).json({

                success: false,

                message:
                    "Invalid email or password."

            });

        }


        const user =
            users[0];


        // ==============================================
        // CHECK ACCOUNT STATUS
        // ==============================================

        if (
            user.status !== "active"
        ) {

            return res.status(403).json({

                success: false,

                message:
                    "This account is inactive."

            });

        }


        // ==============================================
        // CHECK PASSWORD
        // ==============================================

        const passwordMatch =
            await bcrypt.compare(
                password,
                user.password
            );


        if (!passwordMatch) {

            return res.status(401).json({

                success: false,

                message:
                    "Invalid email or password."

            });

        }


        // ==============================================
        // CREATE JWT TOKEN
        // ==============================================

        const token =
            jwt.sign(

                {
                    id:
                        user.id,

                    name:
                        user.name,

                    email:
                        user.email,

                    role:
                        user.role,

                    auth_version:
                        Number(user.auth_version || 0)
                },

                JWT_SECRET,

                {
                    expiresIn:
                        "8h"
                }

            );


        // ==============================================
        // RETURN LOGIN RESPONSE
        // ==============================================

        return res.json({

            success: true,

            message:
                "Login successful.",

            data: {

                token,

                user: {

                    id:
                        user.id,

                    name:
                        user.name,

                    email:
                        user.email,

                    role:
                        user.role,

                    status:
                        user.status,

                    must_change_password:
                        Boolean(user.must_change_password)

                }

            }

        });

    } catch (error) {

        console.error(
            "Login error:",
            error
        );


        return res.status(500).json({

            success: false,

            message:
                "Unable to login."

        });

    }

}

async function changeOwnPassword(req, res) {
    const newPassword = String(req.body?.new_password || "");
    const confirmPassword = String(req.body?.confirm_password || "");
    if (newPassword.length < 12 || newPassword.length > 128 || !/[a-z]/.test(newPassword) || !/[A-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
        return res.status(400).json({ success: false, message: "Use 12–128 characters with at least one lowercase letter, uppercase letter, and number." });
    }
    if (newPassword !== confirmPassword) {
        return res.status(400).json({ success: false, message: "The new passwords do not match." });
    }
    if (!req.user?.must_change_password) {
        return res.status(403).json({ success: false, message: "A password reset is not pending for this account." });
    }

    try {
        const passwordHash = await bcrypt.hash(newPassword, 12);
        const [result] = await pool.query(
            `UPDATE users SET password = ?, must_change_password = 0, auth_version = auth_version + 1
             WHERE id = ? AND auth_version = ? AND status = 'active' AND must_change_password = 1`,
            [passwordHash, req.user.id, Number(req.user.auth_version || 0)]
        );
        if (!result.affectedRows) {
            return res.status(409).json({ success: false, message: "This password reset is no longer valid. Sign in again and retry." });
        }
        return res.json({ success: true, message: "Password updated. Sign in again with your new password." });
    } catch (error) {
        console.error("Change temporary password error:", error.code || error.message);
        return res.status(500).json({ success: false, message: "Unable to update your password." });
    }
}


// ======================================================
// GET CURRENT USER
// ======================================================

async function me(req, res) {

    try {

        const [users] =
            await pool.query(
                `
                SELECT
                    id,
                    name,
                    email,
                    role,
                    status,
                    must_change_password
                FROM users
                WHERE id = ?
                LIMIT 1
                `,
                [
                    req.user.id
                ]
            );


        // ==============================================
        // USER NOT FOUND
        // ==============================================

        if (
            users.length === 0
        ) {

            return res.status(404).json({

                success: false,

                message:
                    "User not found."

            });

        }


        // ==============================================
        // RETURN USER
        // ==============================================

        return res.json({

            success: true,

            data:
                {
                    ...users[0],
                    must_change_password: Boolean(users[0].must_change_password)
                }

        });

    } catch (error) {

        console.error(
            "Get current user error:",
            error
        );


        return res.status(500).json({

            success: false,

            message:
                "Unable to retrieve user."

        });

    }

}


// ======================================================
// EXPORT
// ======================================================

module.exports = {

    login,

    me,

    changeOwnPassword

};
