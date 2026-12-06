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
const OVERDUE_LIMITS_MS = {
    pending: 3 * 24 * 60 * 60 * 1000,
    assigned: 3 * 24 * 60 * 60 * 1000,
    in_progress: 7 * 24 * 60 * 60 * 1000,
    awaiting_payment: 7 * 24 * 60 * 60 * 1000
};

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

function getOverdueInfo(job, now = Date.now()) {
    const status = String(job?.status || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const limitMs = OVERDUE_LIMITS_MS[status];
    if (!limitMs) return null;

    const timestamp = job?.overdue_since || ({
        pending: job?.created_at,
        assigned: job?.assigned_at,
        in_progress: job?.technician_started_at,
        awaiting_payment: job?.updated_at
    })[status];
    if (!timestamp) return null;

    const enteredAt = new Date(String(timestamp).replace(" ", "T"));
    if (Number.isNaN(enteredAt.getTime())) return null;

    const ageMs = Math.max(0, now - enteredAt.getTime());
    return { ageMs, isOverdue: ageMs >= limitMs };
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

                            ${isOverdue ? `<span class="job-overdue-badge">⚠ Overdue · ${escapeHtml(overdueAge(inactivity))}</span>` : ""}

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
searchInput.addEventListener("input", () => originalRender(latestJobs));
document.querySelector("#logoutButton").addEventListener("click", () => {
    localStorage.removeItem("securepro_admin_token");
    localStorage.removeItem("securepro_admin_user");
    window.location.href = "login.html";
});
loadJobs();
