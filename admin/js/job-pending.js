const API_BASE =
    /^(localhost|127\.0\.0\.1)$/.test(
        location.hostname
    )
        ? "http://localhost:5001/api"
        : "/api";

const token = localStorage.getItem("securepro_admin_token");
let adminUser = null;
try { adminUser = JSON.parse(localStorage.getItem("securepro_admin_user") || "null"); } catch (_) { }
if (!token || !adminUser || adminUser.role !== "admin") window.location.href = "login.html";

const tableBody = document.querySelector("#requestsTableBody");
const totalLabel = document.querySelector("#requestTotalLabel");
const errorBox = document.querySelector("#dashboardError");
const searchInput = document.querySelector("#searchInput");
const overdueJobCount = document.querySelector("#overdueJobCount");
const CLOSED_STATUSES = new Set(["completed", "cancelled", "canceled"]);

["#sidebarAdminName", "#topbarAdminName"].forEach(selector => {
    const element = document.querySelector(selector);
    if (element) element.textContent = adminUser?.name || "Admin";
});

function escapeHtml(value) {
    return String(value ?? "—").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" });
}

function formatScheduleDay(value) {
    const raw = String(value || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "—";
    const [year, month, day] = raw.split("-").map(Number);
    return new Date(year, month - 1, day).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" });
}

function getOverdueInfo(job, now = Date.now()) {
    return SoproOverdue.get(job, now);
}

function overdueAge(milliseconds) {
    const hours = Math.floor(milliseconds / (60 * 60 * 1000));
    const days = Math.floor(hours / 24);
    const remainingHours = hours % 24;
    return days ? `${days}d ${remainingHours}h` : `${hours}h`;
}

function formatJobStatus(status) {

    const labels = {

        pending:
            "Pending Assignment",

        assigned:
            "Assigned",

        in_progress:
            "In Progress",

        waiting_parts:
            "Waiting Parts",

        awaiting_payment:
            "Awaiting Payment",

        quotation_required:
            "Quotation Required",

        completed:
            "Completed",

        cancelled:
            "Cancelled"

    };


    return (
        labels[status] ||
        status ||
        "Unknown"
    );

}

async function loadJobs() {
    errorBox.hidden = true;
    tableBody.innerHTML = '<tr><td colspan="5" class="table-loading">Loading job pending list...</td></tr>';
    try {
        const response = await fetch(`${API_BASE}/admin/job-pending`, { headers: { Authorization: `Bearer ${token}` } });
        if (response.status === 401 || response.status === 403) {
            localStorage.removeItem("securepro_admin_token");
            localStorage.removeItem("securepro_admin_user");
            window.location.href = "login.html";
            return;
        }
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || "Unable to load job pending requests.");
        renderJobs(Array.isArray(result.data) ? result.data : []);
    } catch (error) {
        errorBox.textContent = error.message;
        errorBox.hidden = false;
        tableBody.innerHTML = '<tr><td colspan="5" class="table-empty">Unable to load jobs.</td></tr>';
    }
}

async function loadTechnicianRescheduleRequests() {
    const list = document.querySelector("#technicianRescheduleList");
    const count = document.querySelector("#technicianRescheduleCount");
    const error = document.querySelector("#technicianRescheduleError");
    if (!list) return;
    try {
        const response = await fetch(`${API_BASE}/admin/technician-reschedule-requests`, {
            headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
            cache: "no-store"
        });
        const result = await response.json();
        if (response.status === 401 || response.status === 403) {
            localStorage.removeItem("securepro_admin_token");
            localStorage.removeItem("securepro_admin_user");
            window.location.href = "login.html";
            return;
        }
        if (!response.ok || !result.success) throw new Error(result.message || "Unable to load reschedule requests.");
        const rows = Array.isArray(result.data) ? result.data : [];
        if (count) count.textContent = `${rows.length} pending`;
        if (error) error.hidden = true;
        if (!rows.length) {
            list.innerHTML = '<div class="reschedule-empty">No technician reschedule requests are waiting for review.</div>';
            return;
        }
        list.innerHTML = rows.map(row => {
            const newTime = row.requested_time ? ` · ${escapeHtml(row.requested_time)}` : " · Time not set";
            const currentTime = row.current_scheduled_time ? ` · ${escapeHtml(String(row.current_scheduled_time).slice(0, 5))}` : " · Time not set";
            return `<article class="technician-reschedule-card">
                <div class="reschedule-card-heading"><div><strong>${escapeHtml(row.request_code || "Service request")}</strong><span>${escapeHtml(row.customer_name || "Customer")} · ${escapeHtml(row.service_name || "Service")}</span></div><span class="reschedule-pending-badge">Pending review</span></div>
                <div class="reschedule-card-details">
                    <div><small>Technician</small><strong>${escapeHtml(row.technician_name || "Technician")}</strong></div>
                    <div><small>Current appointment</small><strong>${escapeHtml(formatScheduleDay(row.current_scheduled_date))}${currentTime}</strong></div>
                    <div><small>Requested appointment</small><strong>${escapeHtml(formatScheduleDay(row.requested_date))}${newTime}</strong></div>
                </div>
                <p class="reschedule-request-reason"><strong>Reason:</strong> ${escapeHtml(row.reason)}</p>
                <div class="reschedule-review-actions"><button type="button" class="reschedule-review-button approve" data-reschedule-review="approve" data-review-id="${escapeHtml(row.id)}">Approve & update schedule</button><button type="button" class="reschedule-review-button reject" data-reschedule-review="reject" data-review-id="${escapeHtml(row.id)}">Reject</button></div>
            </article>`;
        }).join("");
    } catch (requestError) {
        if (count) count.textContent = "Unavailable";
        if (error) { error.textContent = requestError.message; error.hidden = false; }
        list.innerHTML = '<div class="reschedule-empty">Unable to load technician reschedule requests.</div>';
    }
}

document.querySelector("#technicianRescheduleList")?.addEventListener("click", async event => {
    const button = event.target.closest("[data-reschedule-review]");
    if (!button) return;
    const decision = button.dataset.rescheduleReview;
    const actionText = decision === "approve" ? "approve and update the current schedule" : "reject";
    if (!window.confirm(`Are you sure you want to ${actionText} this reschedule request?`)) return;
    const remarks = window.prompt(decision === "reject" ? "Reason for rejecting this request:" : "Optional review note for the technician:", "");
    if (remarks === null) return;
    if (decision === "reject" && !remarks.trim()) {
        window.alert("Please enter a short reason so the technician knows why the request was declined.");
        return;
    }
    button.disabled = true;
    try {
        const response = await fetch(`${API_BASE}/admin/technician-reschedule-requests/${encodeURIComponent(button.dataset.reviewId)}/review`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ decision, remarks: remarks.trim() })
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || "Unable to review this request.");
        await Promise.all([loadTechnicianRescheduleRequests(), loadJobs()]);
        document.querySelector("#refreshCalendar")?.click();
    } catch (reviewError) {
        window.alert(reviewError.message || "Unable to review this request.");
        button.disabled = false;
    }
});

function renderJobs(jobs) {

    const term =
        searchInput.value
            .trim()
            .toLowerCase();


    const filtered =
        jobs.filter(
            job =>
                [
                    job.request_code,
                    job.customer?.name,
                    job.customer?.phone,
                    job.service?.name,
                    job.technician?.name,
                    job.status
                ]
                    .join(" ")
                    .toLowerCase()
                    .includes(term)
        );

    const overdueIds = new Set(jobs.filter(job =>
        !CLOSED_STATUSES.has(String(job.status || "").toLowerCase()) &&
        getOverdueInfo(job)?.isOverdue
    ).map(job => String(job.id)));
    if (overdueJobCount) {
        overdueJobCount.hidden = overdueIds.size === 0;
        overdueJobCount.textContent = overdueIds.size
            ? `⚠ ${overdueIds.size} overdue by status timeline`
            : "";
    }

    filtered.sort((first, second) => {
        const firstCreated = new Date(String(first.created_at || "").replace(" ", "T")).getTime();
        const secondCreated = new Date(String(second.created_at || "").replace(" ", "T")).getTime();
        return (Number.isFinite(secondCreated) ? secondCreated : 0) -
            (Number.isFinite(firstCreated) ? firstCreated : 0);
    });


    totalLabel.textContent =
        `${filtered.length} job${filtered.length === 1 ? "" : "s"}`;


    if (!filtered.length) {

        tableBody.innerHTML =
            `
            <tr>
                <td
                    colspan="6"
                    class="table-empty"
                >
                    No active jobs found.
                </td>
            </tr>
            `;

        return;

    }


    tableBody.innerHTML =
        filtered.map(
            job => {

                const technicianName =
                    job.technician?.name ||
                    "Not assigned";


                const status =
                    formatJobStatus(
                        job.status
                    );
                const overdueInfo = getOverdueInfo(job);
                const inactivity = overdueInfo?.ageMs || 0;
                const isOverdue = Boolean(overdueInfo?.isOverdue) &&
                    !CLOSED_STATUSES.has(String(job.status || "").toLowerCase());


                const actionLabel =
                    job.technician?.id
                        ? "View Job"
                        : "Assign Technician";


                return `
                    <tr>

                        <td>

                            <span class="request-code">
                                ${escapeHtml(
                                    job.request_code
                                )}
                            </span>

                            <span class="request-date">
                                Submitted
                                ${escapeHtml(
                                    formatDate(
                                        job.created_at
                                    )
                                )}
                            </span>

                        </td>


                        <td>

                            <span class="customer-name">
                                ${escapeHtml(
                                    job.customer?.name
                                )}
                            </span>

                            <span class="customer-phone">
                                ${escapeHtml(
                                    job.customer?.phone
                                )}
                            </span>

                        </td>


                        <td>

                            <span class="service-name">
                                ${escapeHtml(
                                    job.service?.name
                                )}
                            </span>

                        </td>


                        <td>

                            <span class="job-status job-status-${escapeHtml(String(job.status || "pending").toLowerCase())}">
                                ${escapeHtml(
                                    status
                                )}
                            </span>

                            ${isOverdue ? `<span class="job-overdue-badge">⚠ Overdue · ${escapeHtml(overdueInfo.reason)} (${escapeHtml(overdueAge(inactivity))})</span>` : ""}

                            <span class="request-date">
                                ${
                                    job.service?.code === "troubleshoot_repair"
                                        ? "Payment proof: Not required for initial inspection"
                                        : `Payment proof: ${escapeHtml(
                                            formatDate(
                                                job.payment_proof_uploaded_at
                                            )
                                        )}`
                                }
                            </span>

                        </td>


                        <td>

                            <span class="technician-name">
                                ${escapeHtml(
                                    technicianName
                                )}
                            </span>

                            ${
                                job.scheduled_date
                                    ? `
                                        <span class="request-date">
                                            Scheduled:
                                            ${escapeHtml(
                                                job.scheduled_date
                                            )}
                                        </span>
                                    `
                                    : ""
                            }

                            ${job.estimated_completion_date ? `<span class="request-date">Est. completion: ${escapeHtml(formatScheduleDay(job.estimated_completion_date))}</span>` : ""}

                        </td>


                        <td>

                            <a
                                class="view-button"
                                href="request.html?id=${encodeURIComponent(
                                    job.id
                                )}#technicianSelect"
                            >
                                ${actionLabel}
                            </a>

                        </td>

                    </tr>
                `;

            }
        ).join("");

}

let latestJobs = [];
const originalRender = renderJobs;
renderJobs = jobs => { latestJobs = jobs; originalRender(jobs); };
document.querySelector("#refreshButton").addEventListener("click", loadJobs);
document.querySelector("#refreshButton").addEventListener("click", loadTechnicianRescheduleRequests);
searchInput.addEventListener("input", () => originalRender(latestJobs));
document.querySelector("#logoutButton").addEventListener("click", () => {
    localStorage.removeItem("securepro_admin_token");
    localStorage.removeItem("securepro_admin_user");
    window.location.href = "login.html";
});
loadJobs();
loadTechnicianRescheduleRequests();
