const express = require("express");

const {
    login,
    me,
    changeOwnPassword
} = require("../controllers/authController");

const authMiddleware =
    require("../middleware/authMiddleware");

const router = express.Router();


// POST /api/auth/login
router.post(
    "/login",
    login
);


// GET /api/auth/me
router.get(
    "/me",
    authMiddleware,
    me
);

router.post(
    "/change-password",
    authMiddleware,
    changeOwnPassword
);


module.exports = router;
