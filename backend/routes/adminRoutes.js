const express = require("express");

const {
    getRequests,
    getRequestById,
    getDashboardSummary,
    getJobPendingRequests,
    getTechnicians,
    setRequestTestFlag,
    deleteTestRequest,
    updateRequest,
    reviewTechnicianReport
} = require("../controllers/adminController");

const authMiddleware =
    require("../middleware/authMiddleware");

const {
    getPendingCancellationReviews,
    approveCancellationReview,
    rejectCancellationReview
} = require("../controllers/cancellationReviewController");
const {
    saveSubscription: savePushSubscription,
    removeSubscription: removePushSubscription
} = require("../controllers/adminPushController");
const {
    getAdminRescheduleRequests,
    reviewTechnicianRescheduleRequest
} = require("../controllers/technicianRescheduleController");

const requireAdmin =
    authMiddleware.requireAdmin;

const router = express.Router();


// ======================================================
// ALL ADMIN ROUTES REQUIRE ADMIN LOGIN
// ======================================================

router.use(
    authMiddleware,
    requireAdmin
);

router.post("/push-subscriptions", savePushSubscription);
router.delete("/push-subscriptions", removePushSubscription);


// ======================================================
// DASHBOARD
// ======================================================

router.get(
    "/dashboard",
    getDashboardSummary
);


// ======================================================
// TECHNICIANS
// ======================================================

router.get(
    "/technicians",
    getTechnicians
);


// ======================================================
// REQUESTS
// ======================================================

router.get(
    "/requests",
    getRequests
);

router.patch(
    "/requests/:id/test-flag",
    setRequestTestFlag
);

router.delete(
    "/requests/:id",
    deleteTestRequest
);

// Paid requests waiting for technician assignment.
router.get(
    "/job-pending",
    getJobPendingRequests
);

router.get(
    "/technician-reschedule-requests",
    getAdminRescheduleRequests
);

router.post(
    "/technician-reschedule-requests/:id/review",
    reviewTechnicianRescheduleRequest
);

router.get(
    "/cancellation-reviews",
    getPendingCancellationReviews
);

router.post(
    "/cancellation-reviews/:id/approve",
    approveCancellationReview
);

router.post(
    "/cancellation-reviews/:id/reject",
    rejectCancellationReview
);


// ======================================================
// REQUEST DETAILS
// ======================================================

router.get(
    "/requests/:id",
    getRequestById
);



// ======================================================
// UPDATE REQUEST
// ======================================================

router.put(
    "/requests/:id",
    updateRequest
);


// ======================================================
// REVIEW TECHNICIAN REPORT
// ======================================================

router.post(
    "/requests/:id/report/review",
    reviewTechnicianReport
);


module.exports = router;
