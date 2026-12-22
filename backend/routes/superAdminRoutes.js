const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");
const {
    getDashboard,
    getProjects,
    getProjectById,
    getDashboardCategoryFiles
} = require("../controllers/superAdminController");
const {
    saveSubscription,
    removeSubscription
} = require("../controllers/superAdminPushController");
const {
    getNotifications,
    markNotificationRead
} = require("../controllers/superAdminNotificationController");
const {
    listAccounts,
    createAccount,
    updateAccount,
    resetAccountPassword
} = require("../controllers/accountManagementController");

const router = express.Router();

router.use(authMiddleware, authMiddleware.requireSuperAdmin);

// Monitoring endpoints plus the explicitly scoped staff account-management endpoints.
router.get("/visitor-activity", require("../controllers/visitorActivity").summary);
router.get("/dashboard", getDashboard);
router.get("/projects", getProjects);
router.get("/projects/:id", getProjectById);
router.get("/dashboard/files", getDashboardCategoryFiles);
router.get("/notifications", getNotifications);
router.patch("/notifications/:id/read", markNotificationRead);

router.get("/accounts", listAccounts);
router.post("/accounts", createAccount);
router.patch("/accounts/:id", updateAccount);
router.post("/accounts/:id/reset-password", resetAccountPassword);

// A Super Admin can register or remove only their own authenticated browser token.
router.post("/push-subscriptions", saveSubscription);
router.delete("/push-subscriptions", removeSubscription);

module.exports = router;
