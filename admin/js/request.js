/* =========================================================
   SECUREPRO ADMIN — REQUEST DETAILS
   Fixed version
========================================================= */


/* =========================================================
   API CONFIGURATION
========================================================= */

const API_BASE =
    /^(localhost|127\.0\.0\.1)$/.test(
        location.hostname
    )
        ? "http://localhost:5001/api"
        : "/api";

const BACKEND_BASE = "";
/* =========================================================
   GLOBAL DATA
========================================================= */

let requestData = null;
let selectedStatus = null;
let techniciansCache = null;

const $ = (selector) => document.querySelector(selector);


/* =========================================================
   SESSION / AUTH
========================================================= */

function getToken() {
    return localStorage.getItem("securepro_admin_token");
}

function getRequestId() {
    return new URLSearchParams(window.location.search).get("id");
}

function redirectToLogin() {
    window.location.href = "login.html";
}

function clearSession() {
    localStorage.removeItem("securepro_admin_token");
    localStorage.removeItem("securepro_admin_user");
}

function requireToken() {
    if (!getToken()) {
        redirectToLogin();
        return false;
    }
    return true;
}

/*
 * Only a real HTTP 401 logs the admin out.
 * (Matching words like "token" in the message was too fragile.)
 */
function handleAuthError(error) {
    if (error?.status === 401) {
        clearSession();
        redirectToLogin();
        return true;
    }
    return false;
}


/* =========================================================
   GENERAL HELPERS
========================================================= */

function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" });
}

function formatLabel(value) {
    if (value === null || value === undefined || value === "") return "";
    return String(value)
        .replace(/[_-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/\b\w/g, letter => letter.toUpperCase());
}

function formatUnit(unit) {
    if (unit === null || unit === undefined || unit === "") {
        return "";
    }

    if (typeof unit === "string" || typeof unit === "number") {
        return String(unit).trim();
    }

    if (Array.isArray(unit)) {
        return unit
            .map(item => formatUnit(item))
            .filter(Boolean)
            .join(" / ");
    }

    if (typeof unit === "object") {
        return String(
            unit.en ||
            unit.ms ||
            unit.label ||
            unit.name ||
            unit.value ||
            unit.unit ||
            unit.symbol ||
            unit.text ||
            ""
        ).trim();
    }

    return "";
}

/* <input type="date"> needs YYYY-MM-DD, even if the API sends a full ISO string. */
function toDateInputValue(value) {
    const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : "";
}

/* <input type="time"> needs HH:MM. */
function toTimeInputValue(value) {
    const match = String(value || "").match(/^(\d{2}:\d{2})/);
    return match ? match[1] : "";
}

function resolveFileUrl(path) {
    const rawPath = String(path || "").trim();
    if (!rawPath) return "";
    if (rawPath.startsWith("http://") || rawPath.startsWith("https://")) return rawPath;
    return `${BACKEND_BASE}${rawPath.startsWith("/") ? "" : "/"}${rawPath}`;
}

function moneyValue(value) {
    const number = Number(value || 0);
    return Number.isFinite(number) ? number : 0;
}

function moneyText(value) {
    return `RM ${moneyValue(value).toFixed(2)}`;
}

function metaItem(label, value) {
    return `<div class="quotation-meta-item"><div class="label">${escapeHtml(label)}</div><div class="value">${escapeHtml(value)}</div></div>`;
}


/* =========================================================
   STATUS FORMATTERS
========================================================= */

const REQUEST_STATUSES = [
    "pending", "assigned", "in_progress",
    "waiting_parts", "awaiting_payment", "completed", "cancelled"
];

function formatStatus(status) {
    const labels = {
        pending: "Pending",
        assigned: "Assigned",
        in_progress: "In Progress",
        waiting_parts: "Waiting Parts",
        awaiting_payment: "Awaiting Payment",
        completed: "Completed",
        cancelled: "Cancelled"
    };
    return labels[status] || status || "Unknown";
}

function statusClass(status) {
    return REQUEST_STATUSES.includes(status) ? status : "pending";
}

function formatReportStatus(status) {
    const labels = {
        draft: "Draft",
        submitted: "Submitted",
        approved: "Approved",
        rejected: "Rejected"
    };
    return labels[status] || status || "Unknown";
}

function formatInvoiceStatus(status) {
    const labels = {
        draft: "Draft",
        sent: "Sent",
        payment_submitted: "Payment Submitted",
        paid: "Paid",
        cancelled: "Cancelled"
    };
    return labels[status] || status || "Unknown";
}

function formatPaymentStatus(status) {
    const labels = {
        pending: "Pending Verification",
        verified: "Verified",
        rejected: "Rejected"
    };
    return labels[status] || status || "Unknown";
}


/* =========================================================
   RESPONSE PARSER
========================================================= */

async function parseResponse(response) {
    let result = null;

    try {
        result = await response.json();
    } catch {
        result = null;
    }

    if (!response.ok || !result || !result.success) {
        let message = result?.message || `Request failed with HTTP ${response.status}.`;

        if (response.status === 401) {
            message = "Authentication expired. Please login again.";
        } else if (response.status === 403) {
            message = result?.message || "You do not have permission to perform this action.";
        } else if (response.status === 404) {
            message = result?.message || "API endpoint or request was not found.";
        }

        const error = new Error(message);
        error.status = response.status;
        throw error;
    }

    return result;
}


/* =========================================================
   ERROR DISPLAY
========================================================= */

function showError(message) {
    const element = $("#requestError");

    if (!element) {
        console.error(message);
        return;
    }

    element.textContent = message || "Unable to load request.";
    element.hidden = false;
}

function hideError() {
    const element = $("#requestError");
    if (!element) return;
    element.textContent = "";
    element.hidden = true;
}

/* Replaces the "Loading..." placeholders when the first load fails. */
function showLoadFailure() {
    const code = $("#requestCode");
    const service = $("#requestService");
    const badge = $("#requestStatusBadge");

    if (code) code.textContent = "Unable to load request";
    if (service) service.textContent = "";
    if (badge) badge.hidden = true;
}


/* =========================================================
   LOAD REQUEST
   silent = true  →  refresh the data without hiding the page
   or resetting the scroll position (used after actions).
========================================================= */

async function loadRequest({ silent = false } = {}) {
    hideError();

    const requestId = getRequestId();

    if (!requestId) {
        showError("No request ID was provided.");
        showLoadFailure();
        return;
    }

    if (!getToken()) {
        redirectToLogin();
        return;
    }

    const loading = $("#requestLoading");
    const details = $("#requestDetails");

    if (!silent) {
        if (loading) loading.hidden = false;
        if (details) details.hidden = true;
    }

    try {
        const response = await fetch(
            `${API_BASE}/admin/requests/${encodeURIComponent(requestId)}`,
            { method: "GET", headers: { Authorization: `Bearer ${getToken()}` } }
        );

        const result = await parseResponse(response);
        requestData = result.data;
        renderRequest(requestData);

    } catch (error) {
        console.error("Request details error:", error);
        if (handleAuthError(error)) return;

        showError(error.message || "Unable to load request.");
        if (!requestData) showLoadFailure();

    } finally {
        if (!silent && loading) loading.hidden = true;
        if (details && requestData) details.hidden = false;
        if (!silent && requestData && location.hash === "#technicianAssignmentSection") {
            requestAnimationFrame(() => {
                document.querySelector("#technicianAssignmentSection")?.scrollIntoView({
                    behavior: "smooth",
                    block: "start"
                });
            });
        }
    }
}


/* =========================================================
   RENDER REQUEST
========================================================= */

function renderRequest(data) {
    requestData = data;

    renderHeader(data);
    renderCustomer(data);
    renderFilledBy(data);
    renderService(data);
    renderAnswers(data);
    renderNotes(data);
    renderPhotos(data);
    renderProgressReports(data);
    renderTechnicianReport(data);
    renderInvoiceSection(data);
    loadOriginalQuotationHistory();
    renderStatus(data);
    renderAssignment(data);
    renderMeta(data);

    const details = $("#requestDetails");
    if (details) details.hidden = false;

    loadTechnicians(data);
}

function renderFilledBy(data) {
    const filledByAdmin = data.filled_by === "admin";
    const select = $("#filledBySelect");
    const status = $("#filledByStatus");

    if (select) select.value = filledByAdmin ? "admin" : "customer";
    if (status) {
        status.textContent = filledByAdmin ? "Filled by Admin" : "Filled by Customer";
        status.className = `intake-source-status ${filledByAdmin ? "admin" : "customer"}`;
    }
}

async function saveFilledBy() {
    if (!requestData || !getRequestId()) return;

    const select = $("#filledBySelect");
    const button = $("#saveFilledByButton");
    const message = $("#filledByMessage");
    if (!select) return;

    if (button) {
        button.disabled = true;
        button.textContent = "Saving...";
    }
    if (message) message.textContent = "";

    try {
        const response = await fetch(
            `${API_BASE}/admin/requests/${encodeURIComponent(getRequestId())}`,
            {
                method: "PUT",
                headers: {
                    Authorization: `Bearer ${getToken()}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ filled_by: select.value })
            }
        );
        await parseResponse(response);
        await loadRequest({ silent: true });
        if (message) message.textContent = "Saved.";
    } catch (error) {
        console.error("Save form source error:", error);
        if (handleAuthError(error)) return;
        if (message) message.textContent = error.message || "Unable to save.";
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = "Save";
        }
    }
}


/* =========================================================
   HEADER / SERVICE
========================================================= */

function getServiceName(data) {
    return (
        data.service_name ||
        data.service?.name_en ||
        data.service?.name?.en ||
        data.service_name_en ||
        "—"
    );
}

function renderHeader(data) {
    const status = data.status || "pending";

    const requestCode = $("#requestCode");
    const requestService = $("#requestService");
    const statusBadge = $("#requestStatusBadge");

    if (requestCode) requestCode.textContent = data.request_code || "—";
    if (requestService) requestService.textContent = getServiceName(data);

    if (statusBadge) {
        statusBadge.hidden = false;
        statusBadge.textContent = formatStatus(status);
        statusBadge.className = `status-badge ${statusClass(status)}`;
    }
}

function renderService(data) {
    const element = $("#serviceName");
    if (element) element.textContent = getServiceName(data);
}


/* =========================================================
   CUSTOMER
========================================================= */

function renderCustomer(data) {
    const container = $("#customerGrid");
    if (!container) return;

    const customer = data.customer || {};

    const name = customer.name || data.customer_name || "—";
    const phone = customer.phone || data.customer_phone || "";
    const email = customer.email || data.customer_email || "";
    const address = customer.address || data.customer_address || "—";

    const phoneHtml = phone
        ? `<a href="tel:${escapeHtml(phone)}">${escapeHtml(phone)}</a>`
        : "—";

    const emailHtml = email
        ? `<a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>`
        : "—";

    container.innerHTML = `
        <div class="customer-field"><span class="field-label">Customer Name</span><div class="field-value">${escapeHtml(name)}</div></div>
        <div class="customer-field"><span class="field-label">Phone</span><div class="field-value">${phoneHtml}</div></div>
        <div class="customer-field"><span class="field-label">Email</span><div class="field-value">${emailHtml}</div></div>
        <div class="customer-field full-width"><span class="field-label">Installation Address</span><div class="field-value">${escapeHtml(address)}</div></div>
    `;
}


/* =========================================================
   CUSTOMER ANSWERS
   SOURCE OF TRUTH = services.js
========================================================= */

/*
 * services.js contains:
 *
 * SERVICES.cctv.questions
 * SERVICES.alarm.questions
 * SERVICES.access.questions
 * SERVICES.attendance.questions
 * SERVICES.autogate.questions
 * SERVICES.barriergate.questions
 * SERVICES.pabx.questions
 * SERVICES.solar_cctv.questions
 * SERVICES.solar_pump.questions
 * SERVICES.troubleshoot_repair.questions
 *
 * The Admin page must use these definitions directly.
 */

const SERVICE_CATALOG =
    typeof SERVICES !== "undefined"
        ? SERVICES
        : {};


if (!Object.keys(SERVICE_CATALOG).length) {

    console.warn(
        "SecurePro services catalog was not found. " +
        "Make sure services.js is loaded before request.js."
    );

}


/* =========================================================
   ANSWER CODE
========================================================= */

function getAnswerCode(answer) {

    if (!answer) {
        return "";
    }

    return String(
        answer.question_code ||
        answer.question?.id ||
        answer.question?.code ||
        answer.question_id ||
        answer.questionId ||
        answer.code ||
        answer.field_code ||
        answer.field_key ||
        answer.fieldKey ||
        answer.key ||
        ""
    )
        .trim()
        .toLowerCase();

}


/* =========================================================
   FIND SERVICE DEFINITION
========================================================= */

function findServiceDefinition(data) {

    if (!data) {
        return null;
    }


    /*
     * First use the service ID/code.
     */

    const serviceId =
        String(
            data.service_id ||
            data.serviceId ||
            data.service?.id ||
            data.service?.code ||
            data.service_type ||
            data.serviceType ||
            ""
        )
            .trim()
            .toLowerCase();


    if (
        serviceId &&
        SERVICE_CATALOG[serviceId]
    ) {

        return SERVICE_CATALOG[serviceId];

    }


    /*
     * Try the request's service object.
     */

    if (
        data.service &&
        typeof data.service === "object"
    ) {

        const nestedId =
            String(
                data.service.id ||
                data.service.code ||
                ""
            )
                .trim()
                .toLowerCase();

        if (
            nestedId &&
            SERVICE_CATALOG[nestedId]
        ) {

            return SERVICE_CATALOG[nestedId];

        }

    }


    /*
     * If no ID is available, match
     * using the service display name.
     */

    const serviceName =
        String(
            getServiceName(data) || ""
        )
            .trim()
            .toLowerCase();


    if (
        !serviceName ||
        serviceName === "—"
    ) {

        return null;

    }


    return Object.values(
        SERVICE_CATALOG
    ).find(
        service => {

            const englishName =
                String(
                    service?.name?.en ||
                    ""
                )
                    .trim()
                    .toLowerCase();

            const malayName =
                String(
                    service?.name?.ms ||
                    ""
                )
                    .trim()
                    .toLowerCase();

            return (
                englishName === serviceName ||
                malayName === serviceName
            );

        }
    ) || null;

}


/* =========================================================
   FIND QUESTION DEFINITION
========================================================= */

function findQuestionDefinition(
    serviceDefinition,
    questionCode
) {

    if (
        !serviceDefinition ||
        !Array.isArray(
            serviceDefinition.questions
        ) ||
        !questionCode
    ) {

        return null;

    }


    const normalizedCode =
        String(
            questionCode
        )
            .trim()
            .toLowerCase();


    return (
        serviceDefinition.questions.find(
            question => {

                const id =
                    String(
                        question?.id ||
                        ""
                    )
                        .trim()
                        .toLowerCase();

                return id === normalizedCode;

            }
        ) ||
        null
    );

}


/* =========================================================
   QUESTION TITLE
========================================================= */

function getConfiguredQuestionTitle(
    questionDefinition
) {

    if (
        !questionDefinition
    ) {

        return null;

    }


    /*
     * Admin displays English.
     *
     * If English is unavailable,
     * use Malay as fallback.
     */

    const title =
        questionDefinition.title;


    if (
        typeof title === "string"
    ) {

        const text =
            title.trim();

        return text || null;

    }


    if (
        title &&
        typeof title === "object"
    ) {

        return (
            String(
                title.en ||
                title.ms ||
                ""
            ).trim() ||
            null
        );

    }


    return null;

}


/* =========================================================
   OPTION LABEL
========================================================= */

function resolveConfiguredOptionLabel(
    questionDefinition,
    rawValue
) {

    if (
        !questionDefinition ||
        !Array.isArray(
            questionDefinition.options
        )
    ) {

        return null;

    }


    const token =
        String(
            rawValue ?? ""
        )
            .trim()
            .toLowerCase();


    if (!token) {
        return null;
    }


    const match =
        questionDefinition.options.find(
            option => {

                /*
                 * Object option:
                 *
                 * {
                 *     value: "wired",
                 *     label: {
                 *         en: "Wired",
                 *         ms: "Berwayar"
                 *     }
                 * }
                 */

                if (
                    option &&
                    typeof option === "object" &&
                    !Array.isArray(option)
                ) {

                    const optionValue =
                        String(
                            option.value ||
                            option.id ||
                            ""
                        )
                            .trim()
                            .toLowerCase();

                    return (
                        optionValue === token
                    );

                }


                /*
                 * Array option:
                 *
                 * [
                 *     "need_new_gate",
                 *     "Yes, I Need a New Gate",
                 *     "Ya, Saya Memerlukan Pagar Baharu",
                 *     ...
                 * ]
                 */

                if (
                    Array.isArray(option)
                ) {

                    return (
                        String(
                            option[0] ||
                            ""
                        )
                            .trim()
                            .toLowerCase() ===
                        token
                    );

                }


                return false;

            }
        );


    if (!match) {
        return null;
    }


    /*
     * Object option.
     */

    if (
        match &&
        typeof match === "object" &&
        !Array.isArray(match)
    ) {

        if (
            match.label &&
            typeof match.label === "object"
        ) {

            return (
                match.label.en ||
                match.label.ms ||
                match.value ||
                null
            );

        }

        return (
            match.label ||
            match.value ||
            null
        );

    }


    /*
     * Array option.
     */

    if (
        Array.isArray(match)
    ) {

        /*
         * [value, English, Malay, ...]
         */

        return (
            match[1] ||
            match[2] ||
            match[0] ||
            null
        );

    }


    return null;

}


/* =========================================================
   COUNTER VALUES
========================================================= */

function formatConfiguredCounterValues(
    questionDefinition,
    rawValue
) {

    let entries =
        rawValue;


    /*
     * Sometimes MySQL/API returns
     * the counter object as JSON text.
     */

    if (
        typeof entries === "string"
    ) {

        try {

            entries =
                JSON.parse(
                    entries
                );

        } catch {

            return null;

        }

    }


    if (
        !entries ||
        typeof entries !== "object" ||
        Array.isArray(entries)
    ) {

        return null;

    }


    const results = [];


    Object.entries(
        entries
    ).forEach(
        ([key, count]) => {

            if (
                count === null ||
                count === undefined ||
                count === ""
            ) {

                return;

            }


            const counterDefinition =
                Array.isArray(
                    questionDefinition?.counters
                )
                    ? questionDefinition.counters.find(
                        counter =>
                            String(
                                counter?.id ||
                                ""
                            )
                                .toLowerCase() ===
                            String(key)
                                .toLowerCase()
                    )
                    : null;


            let label;


            if (
                counterDefinition?.label
            ) {

                if (
                    typeof counterDefinition.label ===
                    "object"
                ) {

                    label =
                        counterDefinition.label.en ||
                        counterDefinition.label.ms;

                } else {

                    label =
                        counterDefinition.label;

                }

            }


            if (!label) {

                label =
                    formatLabel(
                        key
                    );

            }


            results.push(
                `${label}: ${count}`
            );

        }
    );


    return results.length
        ? results
        : null;

}


/* =========================================================
   NUMBER VALUE
========================================================= */

function formatConfiguredNumber(
    questionDefinition,
    rawValue
) {

    if (
        rawValue === null ||
        rawValue === undefined ||
        rawValue === ""
    ) {

        return "Not specified";

    }


    const unit =
        questionDefinition?.unit;


    if (!unit) {

        return String(
            rawValue
        );

    }


    let unitText = "";


    if (
        typeof unit === "string"
    ) {

        unitText =
            unit;

    } else if (
        typeof unit === "object"
    ) {

        unitText =
            unit.en ||
            unit.ms ||
            "";

    }


    return unitText
        ? `${rawValue} ${unitText}`
        : String(rawValue);

}

/* =========================================================
   GET ANSWER DISPLAY HTML
   Converts answer values into clean UI elements.
========================================================= */

function getAnswerDisplayHtml(answer) {

    /*
     * ------------------------------------------------------
     * 1. COUNTER / JSON OBJECT
     *
     * Example:
     *
     * {"door":1,"window":1,"sliding":1}
     *
     * becomes:
     *
     * Door      1
     * Window    1
     * Sliding   1
     * ------------------------------------------------------
     */

    if (
        answer.question_type === "counter" ||
        answer.type === "counter"
    ) {

        const counterValue =
            answer.text_value;

        if (
            counterValue !== null &&
            counterValue !== undefined &&
            String(counterValue).trim() !== ""
        ) {

            try {

                const values =
                    typeof counterValue === "string"
                        ? JSON.parse(counterValue)
                        : counterValue;

                if (
                    values &&
                    typeof values === "object" &&
                    !Array.isArray(values)
                ) {

                    const entries =
                        Object.entries(values);

                    if (entries.length > 0) {

                        return entries
                            .map(
                                ([key, value]) => {

                                    return `
                                        <div class="answer-counter-row">

                                            <span class="answer-counter-label">

                                                <span class="answer-counter-icon">
                                                    ${getAnswerIcon(key)}
                                                </span>

                                                ${escapeHtml(
                                        formatAnswerLabel(key)
                                    )}

                                            </span>

                                            <strong class="answer-counter-value">
                                                ${escapeHtml(
                                        String(value)
                                    )}
                                            </strong>

                                        </div>
                                    `;

                                }
                            )
                            .join("");

                    }

                }

            } catch (error) {

                /*
                 * If the value is not valid JSON,
                 * continue with normal answer handling.
                 */

            }

        }

    }


    /*
     * ------------------------------------------------------
     * 2. SELECTED OPTIONS
     * ------------------------------------------------------
     */

    if (
        Array.isArray(answer.options) &&
        answer.options.length > 0
    ) {

        const optionValues =
            answer.options
                .map(
                    option => {

                        return (
                            option.label?.en ||
                            option.option_label_en ||
                            option.value ||
                            option.option_value ||
                            ""
                        );

                    }
                )
                .filter(Boolean);

        const uniqueOptions =
            removeDuplicateValues(
                optionValues
            );

        if (uniqueOptions.length > 0) {

            return uniqueOptions
                .map(
                    option => `
                        <span class="answer-chip answer-chip-modern">
                            ${escapeHtml(
                        formatAnswerText(
                            option
                        )
                    )}
                        </span>
                    `
                )
                .join("");

        }

    }


    /*
     * ------------------------------------------------------
     * 3. answer.answer
     * ------------------------------------------------------
     */

    if (
        answer.answer !== null &&
        answer.answer !== undefined &&
        String(answer.answer).trim() !== ""
    ) {

        const rawAnswer =
            answer.answer;

        /*
         * Try JSON first.
         * This handles cases where the backend
         * stores JSON in answer.answer instead
         * of text_value.
         */

        if (
            typeof rawAnswer === "object" &&
            !Array.isArray(rawAnswer)
        ) {

            return renderObjectAnswer(
                rawAnswer
            );

        }

        if (
            typeof rawAnswer === "string" &&
            rawAnswer.trim().startsWith("{")
        ) {

            try {

                const parsed =
                    JSON.parse(rawAnswer);

                if (
                    parsed &&
                    typeof parsed === "object" &&
                    !Array.isArray(parsed)
                ) {

                    return renderObjectAnswer(
                        parsed
                    );

                }

            } catch (error) {

                // Continue with normal text handling.

            }

        }

        return renderTextAnswer(
            normalizeAnswerText(
                rawAnswer
            )
        );

    }


    /*
     * ------------------------------------------------------
     * 4. NUMBER
     * ------------------------------------------------------
     */

    if (
        answer.number_value !== null &&
        answer.number_value !== undefined
    ) {

        const rawNumber =
            Number(
                answer.number_value
            );

        let numberValue;

        if (!Number.isNaN(rawNumber)) {

            const questionCode =
                String(
                    answer.question_code || ""
                ).toLowerCase();

            const decimalFields = [
                "arm_length",
                "pump_height",
                "pipe_length",
                "length",
                "width",
                "height",
                "size",
                "dimension"
            ];

            const isDecimalField =
                decimalFields.includes(
                    questionCode
                );

            if (isDecimalField) {

                numberValue =
                    rawNumber
                        .toFixed(2)
                        .replace(/\.?0+$/, "");

            } else {

                numberValue =
                    Math.round(
                        rawNumber
                    ).toString();

            }

        } else {

            numberValue =
                String(
                    answer.number_value
                );

        }

        const unit =
            formatUnit(
                answer.unit
            );

        return `
            <span class="answer-chip answer-chip-modern">
                ${escapeHtml(
            unit
                ? `${numberValue} ${unit}`
                : numberValue
        )}
            </span>
        `;

    }


    /*
     * ------------------------------------------------------
     * 5. TEXT
     * ------------------------------------------------------
     */

    if (
        answer.text_value !== null &&
        answer.text_value !== undefined &&
        String(answer.text_value).trim() !== ""
    ) {

        const text =
            String(
                answer.text_value
            ).trim();

        /*
         * Check whether text_value contains JSON.
         */

        if (
            text.startsWith("{") &&
            text.endsWith("}")
        ) {

            try {

                const parsed =
                    JSON.parse(text);

                if (
                    parsed &&
                    typeof parsed === "object" &&
                    !Array.isArray(parsed)
                ) {

                    return renderObjectAnswer(
                        parsed
                    );

                }

            } catch (error) {

                // Normal text handling.

            }

        }

        return renderTextAnswer(
            normalizeAnswerText(
                text
            )
        );

    }


    /*
     * ------------------------------------------------------
     * 6. EMPTY
     * ------------------------------------------------------
     */

    return `
        <span class="answer-empty">
            Not specified
        </span>
    `;

}

/* =========================================================
   RENDER OBJECT ANSWER
========================================================= */

function renderObjectAnswer(values) {

    if (
        !values ||
        typeof values !== "object" ||
        Array.isArray(values)
    ) {

        return `
            <span class="answer-empty">
                Not specified
            </span>
        `;

    }

    const entries =
        Object.entries(values);

    if (!entries.length) {

        return `
            <span class="answer-empty">
                Not specified
            </span>
        `;

    }

    return entries
        .map(
            ([key, value]) => {

                return `
                    <div class="answer-counter-row">

                        <span class="answer-counter-label">

                            <span class="answer-counter-icon">
                                ${getAnswerIcon(key)}
                            </span>

                            ${escapeHtml(
                    formatAnswerLabel(key)
                )}

                        </span>

                        <strong class="answer-counter-value">
                            ${escapeHtml(
                    formatCounterValue(value)
                )}
                        </strong>

                    </div>
                `;

            }
        )
        .join("");

}


/* =========================================================
   RENDER TEXT ANSWER
========================================================= */

function renderTextAnswer(value) {

    if (
        value === null ||
        value === undefined ||
        String(value).trim() === ""
    ) {

        return `
            <span class="answer-empty">
                Not specified
            </span>
        `;

    }

    /*
     * If multiple comma-separated values exist,
     * show each one as a chip.
     */

    const parts =
        String(value)
            .split(",")
            .map(
                part =>
                    part.trim()
            )
            .filter(Boolean);

    const unique =
        removeDuplicateValues(
            parts
        );

    if (unique.length > 1) {

        return unique
            .map(
                part => `
                    <span class="answer-chip answer-chip-modern">
                        ${escapeHtml(
                    formatAnswerText(
                        part
                    )
                )}
                    </span>
                `
            )
            .join("");

    }

    return `
        <span class="answer-chip answer-chip-modern">
            ${escapeHtml(
        formatAnswerText(
            unique[0] || value
        )
    )}
        </span>
    `;

}


/* =========================================================
   FORMAT ANSWER LABEL
========================================================= */

function formatAnswerLabel(value) {

    if (
        value === null ||
        value === undefined
    ) {

        return "";

    }

    return String(value)
        .replace(
            /[_-]+/g,
            " "
        )
        .replace(
            /([a-z])([A-Z])/g,
            "$1 $2"
        )
        .replace(
            /\s+/g,
            " "
        )
        .trim()
        .replace(
            /\b\w/g,
            character =>
                character.toUpperCase()
        );

}


/* =========================================================
   FORMAT ANSWER TEXT
========================================================= */

function formatAnswerText(value) {

    if (
        value === null ||
        value === undefined
    ) {

        return "";

    }

    const text =
        String(value)
            .trim();

    /*
     * Common boolean values.
     */

    if (
        text.toLowerCase() === "yes"
    ) {

        return "YES";

    }

    if (
        text.toLowerCase() === "no"
    ) {

        return "NO";

    }

    /*
     * Common option values.
     */

    return text
        .replace(
            /[_-]+/g,
            " "
        )
        .replace(
            /\s+/g,
            " "
        )
        .trim()
        .toUpperCase();

}


/* =========================================================
   FORMAT COUNTER VALUE
========================================================= */

function formatCounterValue(value) {

    if (
        value === null ||
        value === undefined
    ) {

        return "0";

    }

    /*
     * Boolean counter values.
     */

    if (
        value === true
    ) {

        return "Yes";

    }

    if (
        value === false
    ) {

        return "No";

    }

    return String(
        value
    );

}


/* =========================================================
   ANSWER ICON
========================================================= */

function getAnswerIcon(key) {

    const normalized =
        String(
            key || ""
        )
            .toLowerCase()
            .replace(
                /[_-]+/g,
                " "
            );

    if (
        normalized.includes("door")
    ) {

        return "🚪";

    }

    if (
        normalized.includes("window")
    ) {

        return "🪟";

    }

    if (
        normalized.includes("sliding")
    ) {

        return "↔";

    }

    if (
        normalized.includes("camera")
    ) {

        return "📷";

    }

    if (
        normalized.includes("sensor")
    ) {

        return "◉";

    }

    if (
        normalized.includes("gate")
    ) {

        return "▣";

    }

    if (
        normalized.includes("unit")
    ) {

        return "▤";

    }

    return "•";

}
/* =========================================================
   NORMALIZE RAW ANSWER
========================================================= */

function getAnswerDisplayValue(
    answer
) {

    if (!answer) {
        return "Not specified";
    }


    const isEmpty =
        value =>
            value === null ||
            value === undefined ||
            value === "";


    let value =
        answer.answer;


    /*
     * Number answer.
     */

    if (
        isEmpty(value) &&
        !isEmpty(
            answer.number_value
        )
    ) {

        value =
            answer.number_value;

    }


    /*
     * Text answer.
     */

    if (
        isEmpty(value) &&
        !isEmpty(
            answer.text_value
        )
    ) {

        value =
            answer.text_value;

    }


    /*
     * Database may return selected
     * options separately.
     */

    if (
        isEmpty(value) &&
        Array.isArray(
            answer.options
        ) &&
        answer.options.length
    ) {

        value =
            answer.options
                .map(
                    option =>
                        option.option_value ||
                        option.value ||
                        option.option_label_en ||
                        option.label?.en ||
                        ""
                )
                .filter(Boolean);

    }


    return isEmpty(value)
        ? "Not specified"
        : value;

}


/* =========================================================
   FORMAT ONE ANSWER USING SERVICES.JS
========================================================= */

function formatConfiguredAnswer(
    questionDefinition,
    rawValue
) {

    if (
        rawValue === null ||
        rawValue === undefined ||
        rawValue === ""
    ) {

        return "Not specified";

    }


    /*
     * COUNTER
     */

    if (
        questionDefinition?.type ===
        "counter"
    ) {

        const counters =
            formatConfiguredCounterValues(
                questionDefinition,
                rawValue
            );

        if (counters) {

            return counters;

        }

    }


    /*
     * NUMBER
     */

    if (
        questionDefinition?.type ===
        "number"
    ) {

        return formatConfiguredNumber(
            questionDefinition,
            rawValue
        );

    }


    /*
     * MULTI
     */

    if (
        questionDefinition?.type ===
        "multi" ||
        Array.isArray(rawValue)
    ) {

        const values =
            Array.isArray(rawValue)
                ? rawValue
                : [rawValue];


        return values
            .map(
                value =>
                    resolveConfiguredOptionLabel(
                        questionDefinition,
                        value
                    ) ||
                    normalizeAnswerText(
                        value
                    )
            )
            .filter(Boolean);

    }


    /*
     * SINGLE
     */

    if (
        questionDefinition?.type ===
        "single"
    ) {

        return (
            resolveConfiguredOptionLabel(
                questionDefinition,
                rawValue
            ) ||
            normalizeAnswerText(
                rawValue
            )
        );

    }


    /*
     * TEXT / TEXTAREA / FALLBACK
     */

    if (
        typeof rawValue ===
        "object"
    ) {

        return Object.entries(
            rawValue
        ).map(
            ([key, value]) =>
                `${formatLabel(key)}: ${value}`
        );

    }


    return normalizeAnswerText(
        rawValue
    );

}


/* =========================================================
   CUSTOMER ANSWERS
========================================================= */

function renderAnswers(data) {
    const container = document.querySelector("#answersGrid");
    if (!container) return;

    const answers = Array.isArray(data?.answers) ? data.answers : [];
    if (!answers.length) {
        container.innerHTML = `<div class="empty-state"><strong>No customer requirements found</strong><span>This request does not contain any service answers.</span></div>`;
        return;
    }

    const extraDefinitions = [
        { code: "inspection_purpose_other_text", title: "other inspection purpose", parentCode: "inspection_purpose", parentTitle: "inspection purpose" },
        { code: "inspection_systems_other_text", title: "other system or service", parentCode: "inspection_systems", parentTitle: "system / service" },
        { code: "inspection_targets_other_text", title: "other inspection area", parentCode: "inspection_targets", parentTitle: "what needs to be inspected?" },
        { code: "premise_type_other_text", title: "other premise type", parentCode: "site_details_premise_type", parentTitle: "premise type" }
    ];
    const codeOf = a => String(a?.question_code || a?.code || "").trim().toLowerCase();
    const titleOf = a => String(a?.question?.en || a?.question_en || a?.question || a?.question_code || "").trim().toLowerCase();
    const rawValues = a => {
        const raw = a?.text_value ?? a?.answer ?? "";
        try {
            const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
            if (Array.isArray(parsed)) return parsed.map(v => String(v).toLowerCase());
            if (parsed && typeof parsed === "object") return Object.values(parsed).map(v => String(v).toLowerCase());
        } catch (_) { }
        return [String(raw).trim().toLowerCase()];
    };
    const extraTextByParent = new Map();
    const extraAnswers = new Set();
    answers.forEach(a => {
        const code = codeOf(a), title = titleOf(a);
        const def = extraDefinitions.find(d => code === d.code || title === d.title);
        if (!def) return;
        extraAnswers.add(a);
        const value = String(a?.text_value ?? a?.answer ?? "").trim();
        if (value) extraTextByParent.set(def.parentCode, value);
    });
    const parentCodeFor = a => {
        const code = codeOf(a), title = titleOf(a);
        const def = extraDefinitions.find(d => code === d.parentCode || title === d.parentTitle);
        return def?.parentCode || "";
    };

    container.innerHTML = answers.filter(a => {
        if (!extraAnswers.has(a)) return true;
        const code = codeOf(a), title = titleOf(a);
        const def = extraDefinitions.find(d => code === d.code || title === d.title);
        return !answers.some(parent => parent !== a && parentCodeFor(parent) === def?.parentCode);
    }).map((answer, index) => {
        const question = answer.question?.en || answer.question_en || answer.question_code || "Customer Requirement";
        let answerHtml = getAnswerDisplayHtml(answer);
        const parentCode = parentCodeFor(answer);
        const otherText = parentCode ? extraTextByParent.get(parentCode) : "";
        if (otherText && rawValues(answer).includes("other")) {
            answerHtml = `${answerHtml || ""}${answerHtml ? " — " : ""}${escapeHtml(otherText)}`;
        }
        return `
            <article class="answer-item">
                <div class="answer-index">${String(index + 1).padStart(2, "0")}</div>
                <div class="answer-content">
                    <div class="answer-question">${escapeHtml(question)}</div>
                    ${answer.description?.en ? `<div class="answer-description">${escapeHtml(answer.description.en)}</div>` : ""}
                    <div class="answer-value answer-value-modern">${answerHtml || "Not specified"}</div>
                    ${answer.unit ? `<div class="answer-unit">${escapeHtml(formatUnit(answer.unit))}</div>` : ""}
                </div>
            </article>`;
    }).join("");
}

/* =========================================================
   FALLBACK ONLY
========================================================= */

/*
 * This function is intentionally kept only as a
 * compatibility fallback for old records/API responses.
 *
 * New/current questions MUST come from services.js.
 */

function getQuestionDisplayLabel(
    answer
) {

    const candidates = [

        answer?.question?.en,

        answer?.question_en,

        answer?.title?.en,

        answer?.title_en,

        answer?.label?.en,

        answer?.label_en,

        answer?.name?.en,

        answer?.field_label?.en,

        answer?.field_label,

        typeof answer?.question ===
            "string"
            ? answer.question
            : null

    ];


    for (
        const candidate of candidates
    ) {

        const text =
            String(
                candidate || ""
            ).trim();


        if (
            text &&
            text.toLowerCase() !==
            "customer requirement"
        ) {

            return text;

        }

    }


    const code =
        getAnswerCode(
            answer
        );


    if (code) {

        return formatLabel(
            code
        );

    }


    return "Customer Requirement";

}


/* =========================================================
   NORMALIZE ANSWER TEXT
========================================================= */

function normalizeAnswerText(
    value
) {

    if (
        value === null ||
        value === undefined
    ) {

        return "Not specified";

    }


    const text =
        String(value)
            .trim();


    if (!text) {

        return "Not specified";

    }


    /*
     * Remove duplicate comma-separated
     * values while preserving order.
     */

    if (
        text.includes(",")
    ) {

        const parts =
            text
                .split(",")
                .map(
                    part =>
                        part.trim()
                )
                .filter(Boolean);


        const unique =
            removeDuplicateValues(
                parts
            );


        return unique.join(
            ", "
        );

    }


    return text;

}


/* =========================================================
   REMOVE DUPLICATES
========================================================= */

function removeDuplicateValues(
    values
) {

    const seen =
        new Set();


    return values.filter(
        value => {

            const normalized =
                String(value)
                    .trim()
                    .toLowerCase();


            if (!normalized) {
                return false;
            }


            if (
                seen.has(
                    normalized
                )
            ) {

                return false;

            }


            seen.add(
                normalized
            );


            return true;

        }
    );

}

/* =========================================================
   CUSTOMER NOTES
   (values are written on ONE line — the CSS uses
   white-space: pre-wrap, so extra whitespace would show.)
========================================================= */

function renderNotes(data) {
    const container = $("#customerNotes");
    if (!container) return;

    const notes = data.customer_notes || data.customer?.notes || "";

    if (!String(notes).trim()) {
        container.innerHTML = `<div class="empty-state">The customer did not provide additional notes.</div>`;
        return;
    }

    container.innerHTML = `<p class="notes-text">${escapeHtml(notes)}</p>`;
}


/* =========================================================
   CUSTOMER PHOTOS
========================================================= */

function renderPhotos(data) {
    const container = $("#photosGrid");
    const count = $("#photoCount");
    if (!container) return;

    const photos = Array.isArray(data.photos) ? data.photos : [];

    if (count) {
        count.textContent = `${photos.length} ${photos.length === 1 ? "photo" : "photos"}`;
    }

    if (!photos.length) {
        container.innerHTML = `<div class="empty-state">No photos were uploaded with this request.</div>`;
        return;
    }

    container.innerHTML = photos.map((photo, index) => {
        const url = resolveFileUrl(photo.file_path);
        const fileName = photo.file_name || `Customer Photo ${index + 1}`;

        return `<a class="photo-card" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(url)}" alt="${escapeHtml(fileName)}" loading="lazy" onerror="this.style.display='none';"><span class="photo-name">${escapeHtml(fileName)}</span></a>`;
    }).join("");
}


/* =========================================================
   MEDIA CARD (shared by progress + completion media)
========================================================= */

function renderMediaCard(item, index, { cardClass, nameClass = "", fallbackName }) {
    const url = resolveFileUrl(item.file_path);

    const type =
        item.media_type ||
        (item.mime_type?.startsWith("video/") ? "video" : "image");

    const fileName = item.file_name || `${fallbackName} ${index + 1}`;
    const nameAttr = nameClass ? ` class="${nameClass}"` : "";

    if (type === "video") {
        return `<div class="${cardClass}"><video src="${escapeHtml(url)}" controls preload="metadata"></video><span${nameAttr}>${escapeHtml(fileName)}</span></div>`;
    }

    return `<a class="${cardClass}" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(url)}" alt="${escapeHtml(fileName)}" loading="lazy"><span${nameAttr}>${escapeHtml(fileName)}</span></a>`;
}

function renderProgressMedia(item, index) {
    return renderMediaCard(item, index, {
        cardClass: "progress-media-card",
        fallbackName: "Progress Media"
    });
}


/* =========================================================
   SERVICE PROGRESS
========================================================= */

function renderProgressReports(data) {
    const timeline = $("#progressTimeline");
    const empty = $("#progressReportsEmpty");
    if (!timeline) return;

    const reports = Array.isArray(data.progress_reports)
        ? data.progress_reports.filter(report => report.report_type === "progress")
        : [];

    if (!reports.length) {
        timeline.innerHTML = "";
        if (empty) empty.hidden = false;
        return;
    }

    if (empty) empty.hidden = true;

    timeline.innerHTML = reports.map((report, index) => {
        const number = report.progress_number || index + 1;
        const title = report.report_title || `Progress Update ${number}`;
        const media = Array.isArray(report.media) ? report.media : [];

        const statusKey = ["draft", "submitted", "approved", "rejected"].includes(report.status)
            ? report.status
            : "unknown";

        const mediaHtml = media.length
            ? `<div class="progress-media-section"><div class="progress-media-heading"><span>Progress Media</span><span>${media.length} ${media.length === 1 ? "file" : "files"}</span></div><div class="progress-media-grid">${media.map((item, i) => renderProgressMedia(item, i)).join("")}</div></div>`
            : "";

        const remarksHtml = report.review_remarks
            ? `<div class="progress-review-remarks"><div class="report-label">Admin Remarks</div><div class="report-value">${escapeHtml(report.review_remarks)}</div></div>`
            : "";

        return `<article class="progress-item"><div class="progress-marker">${escapeHtml(number)}</div><div class="progress-card"><div class="progress-card-header"><div><div class="progress-kicker">Progress Update ${escapeHtml(number)}</div><h3 class="progress-title">${escapeHtml(title)}</h3></div><div class="progress-meta"><span class="progress-status ${statusKey}">${escapeHtml(formatReportStatus(report.status))}</span><span class="progress-date">${escapeHtml(formatDate(report.submitted_at || report.created_at))}</span></div></div><div class="progress-grid"><div class="progress-field progress-field-full"><div class="report-label">Work Performed</div><div class="report-value">${escapeHtml(report.work_performed || "—")}</div></div><div class="progress-field progress-field-full"><div class="report-label">Findings</div><div class="report-value">${escapeHtml(report.findings || "—")}</div></div><div class="progress-field"><div class="report-label">Materials Used</div><div class="report-value">${escapeHtml(report.materials_used || "—")}</div></div><div class="progress-field"><div class="report-label">Technician Notes</div><div class="report-value">${escapeHtml(report.technician_notes || "—")}</div></div><div class="progress-field"><div class="report-label">Reported By</div><div class="report-value report-writer-display">${escapeHtml(report.reported_by || "—")}</div></div></div>${mediaHtml}${remarksHtml}</div></article>`;
    }).join("");
}


/* =========================================================
   TECHNICIAN FINAL REPORT
========================================================= */

function setReportBadge(statusKey, label) {
    const badge = $("#technicianReportStatus");
    if (!badge) return;
    badge.textContent = label;
    badge.className = `status-badge report-${statusKey}`;
}

function renderTechnicianReport(data) {
    const card = $("#technicianReportCard");
    if (!card) return;

    const report = data.report || null;
    card.hidden = false;

    const work = $("#reportWorkPerformed");
    const findings = $("#reportFindings");
    const materials = $("#reportMaterialsUsed");
    const notes = $("#reportTechnicianNotes");
    const reportedBy = $("#reportReportedBy");

    if (!report) {
        setReportBadge("none", "No report submitted");

        if (work) work.textContent = "The technician has not submitted a work report yet.";
        if (findings) findings.textContent = "—";
        if (materials) materials.textContent = "—";
        if (notes) notes.textContent = "—";
        if (reportedBy) reportedBy.textContent = "—";

        const remarksCard = $("#reportReviewRemarks");
        if (remarksCard) remarksCard.hidden = true;

        renderCompletionMedia([]);
        hideReportReview();
        return;
    }

    const statusKey = ["draft", "submitted", "approved", "rejected"].includes(report.status)
        ? report.status
        : "none";

    setReportBadge(statusKey, formatReportStatus(report.status));

    if (work) work.textContent = report.work_performed || "—";
    if (findings) findings.textContent = report.findings || "—";
    if (materials) materials.textContent = report.materials_used || "—";
    if (notes) notes.textContent = report.technician_notes || "—";
    if (reportedBy) reportedBy.textContent = report.reported_by || "—";

    const remarksCard = $("#reportReviewRemarks");
    const remarksText = $("#reportReviewRemarksText");

    if (remarksCard && remarksText) {
        if (report.review_remarks && String(report.review_remarks).trim()) {
            remarksCard.hidden = false;
            remarksText.textContent = report.review_remarks;
        } else {
            remarksCard.hidden = true;
            remarksText.textContent = "";
        }
    }

    renderCompletionMedia(
        data.completion_media || report.completion_media || report.media || []
    );

    setupReportReview(report);
}

function renderCompletionMedia(media) {
    const grid = $("#completionMediaGrid");
    const count = $("#completionMediaCount");
    if (!grid) return;

    const items = Array.isArray(media) ? media : [];

    if (count) {
        count.textContent = `${items.length} ${items.length === 1 ? "file" : "files"}`;
    }

    if (!items.length) {
        grid.innerHTML = `<div class="empty-state">No completion photos or videos were uploaded.</div>`;
        return;
    }

    grid.innerHTML = items.map((item, index) =>
        renderMediaCard(item, index, {
            cardClass: "photo-card",
            nameClass: "photo-name",
            fallbackName: "Completion Media"
        })
    ).join("");
}


/* =========================================================
   REPORT REVIEW
========================================================= */

function hideReportReview() {
    const section = $("#reportReviewSection");
    if (section) section.hidden = true;
}

function setupReportReview(report) {
    const section = $("#reportReviewSection");
    const approveButton = $("#approveReportButton");
    const rejectButton = $("#rejectReportButton");
    const rejectForm = $("#rejectForm");
    const cancelRejectButton = $("#cancelRejectButton");
    const confirmRejectButton = $("#confirmRejectButton");

    if (!section || !approveButton || !rejectButton) return;

    // Only submitted reports can be reviewed.
    if (!report || report.status !== "submitted") {
        section.hidden = true;
        return;
    }

    section.hidden = false;
    if (rejectForm) rejectForm.hidden = true;

    approveButton.onclick = async () => {
        const confirmed = window.confirm(
            "Are you sure you want to approve this technician report?\n\n" +
            "The service request will be moved to Awaiting Payment. " +
            "It will only become Completed after the final payment is verified."
        );

        if (!confirmed) return;
        await reviewTechnicianReport("approve");
    };

    rejectButton.onclick = () => {
        if (rejectForm) rejectForm.hidden = false;
        $("#rejectReason")?.focus();
    };

    if (cancelRejectButton) {
        cancelRejectButton.onclick = () => {
            if (rejectForm) rejectForm.hidden = true;
            const reason = $("#rejectReason");
            if (reason) reason.value = "";
        };
    }

    if (confirmRejectButton) {
        confirmRejectButton.onclick = async () => {
            const reason = ($("#rejectReason")?.value || "").trim();

            if (!reason) {
                alert("Please enter a rejection reason.");
                return;
            }

            await reviewTechnicianReport("reject", reason);
        };
    }
}

async function reviewTechnicianReport(action, reason = "") {
    if (!requestData) return;

    const approveButton = $("#approveReportButton");
    const rejectButton = $("#rejectReportButton");
    const confirmRejectButton = $("#confirmRejectButton");

    if (approveButton) approveButton.disabled = true;
    if (rejectButton) rejectButton.disabled = true;
    if (confirmRejectButton) confirmRejectButton.disabled = true;

    if (action === "approve") {
        if (approveButton) approveButton.textContent = "Approving...";
    } else if (confirmRejectButton) {
        confirmRejectButton.textContent = "Rejecting...";
    }

    try {
        const response = await fetch(
            `${API_BASE}/admin/requests/${encodeURIComponent(requestData.id)}/report/review`,
            {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${getToken()}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ action, reason })
            }
        );

        const result = await parseResponse(response);

        await loadRequest({ silent: true });
        alert(result.message || "Report review completed.");

    } catch (error) {
        console.error("Review technician report error:", error);
        if (handleAuthError(error)) return;
        alert(error.message || "Unable to review technician report.");

    } finally {
        if (approveButton) {
            approveButton.disabled = false;
            approveButton.textContent = "✓ Approve Report";
        }
        if (rejectButton) {
            rejectButton.disabled = false;
            rejectButton.textContent = "✕ Reject Report";
        }
        if (confirmRejectButton) {
            confirmRejectButton.disabled = false;
            confirmRejectButton.textContent = "Reject Report";
        }
    }
}


/* =========================================================
   INVOICE HELPERS
========================================================= */

/* Newest first, without relying on backend ordering. */
function sortInvoices(invoices) {
    return [...invoices].sort((a, b) => {
        const timeA = new Date(a.created_at).getTime();
        const timeB = new Date(b.created_at).getTime();
        if (Number.isNaN(timeA) || Number.isNaN(timeB)) return 0;
        return timeB - timeA;
    });
}

/* The invoice currently in play = newest one that is not cancelled. */
function getActiveInvoice(data) {
    const invoices = Array.isArray(data?.invoices) ? data.invoices : [];
    return sortInvoices(invoices).find(invoice => invoice.status !== "cancelled") || null;
}


/* =========================================================
   INVOICE SECTION
========================================================= */

function renderPaymentRow(payment) {
    const proofUrl = resolveFileUrl(payment.payment_proof_url);
    const status = payment.status || "pending";

    const fileName = payment.payment_proof_name
        ? `<span class="payment-file-name">${escapeHtml(payment.payment_proof_name)}</span>`
        : "";

    const meta = [
        metaItem("Submitted", formatDate(payment.submitted_at)),
        payment.verified_at ? metaItem("Verified", formatDate(payment.verified_at)) : "",
        payment.remarks ? metaItem("Remarks", payment.remarks) : ""
    ].join("");

    const proofLink = proofUrl
        ? `<div class="invoice-actions"><a class="invoice-link" href="${escapeHtml(proofUrl)}" target="_blank" rel="noopener noreferrer">View Payment Proof</a></div>`
        : "";

    const verifyActions = status === "pending"
        ? `<div class="invoice-verify-actions"><button type="button" class="approve-button" data-verify-payment="${escapeHtml(payment.id)}">✓ Confirm Payment</button><button type="button" class="reject-button" data-reject-payment="${escapeHtml(payment.id)}">✕ Reject Payment</button></div>`
        : "";

    return `<div class="payment-row"><div class="payment-row-header"><div><strong>Payment Proof</strong>${fileName}</div><span class="payment-${escapeHtml(status)}">${escapeHtml(formatPaymentStatus(status))}</span></div><div class="invoice-meta-grid">${meta}</div>${proofLink}${verifyActions}</div>`;
}

function loadReferralForRequest() {
    // Referral rewards are managed from the dedicated Invoices & Payments page.
    // Intentionally no-op on Service Request detail.
}

function renderInvoiceSection(data) {
    const container = $("#invoiceHistory");
    const verificationPanel = $("#paymentVerificationPanel");
    if (!container) return;

    const invoices = sortInvoices(Array.isArray(data.invoices) ? data.invoices : []);
    const active = getActiveInvoice(data);

    if (!invoices.length) {
        container.innerHTML = `<div class="empty-state">No final invoice has been uploaded yet.</div>`;
    } else {
        container.innerHTML = invoices.map(invoice => {
            const payments = Array.isArray(invoice.payments) ? invoice.payments : [];

            const paymentHtml = payments.length
                ? payments.map(renderPaymentRow).join("")
                : `<div class="empty-state">No payment proof has been uploaded for this invoice.</div>`;

            // Admin does not enter an amount, so hide amounts that are empty.
            const meta = [
                moneyValue(invoice.total_amount) > 0 ? metaItem("Invoice Total", moneyText(invoice.total_amount)) : "",
                moneyValue(invoice.amount_paid) > 0 ? metaItem("Amount Paid", moneyText(invoice.amount_paid)) : "",
                moneyValue(invoice.balance_due) > 0 ? metaItem("Balance Due", moneyText(invoice.balance_due)) : "",
                metaItem("Created By", invoice.created_by_name || "—")
            ].join("");

            const invoiceUrl = resolveFileUrl(invoice.invoice_file_url);

            const invoiceLink = invoiceUrl
                ? `<div class="invoice-actions"><a class="invoice-link" href="${escapeHtml(invoiceUrl)}" target="_blank" rel="noopener noreferrer">View Final Invoice PDF</a></div>`
                : "";

            return `<div class="invoice-card"><div class="invoice-card-header"><div><h3>${escapeHtml(invoice.invoice_number || "Final Invoice")}</h3><small>Uploaded ${escapeHtml(formatDate(invoice.created_at))}</small></div><span class="invoice-status">${escapeHtml(formatInvoiceStatus(invoice.status))}</span></div><div class="invoice-meta-grid">${meta}</div>${invoiceLink}<div class="payment-list"><div class="payment-list-title">Customer Payment Proof</div>${paymentHtml}</div></div>`;
        }).join("");
    }

    if (verificationPanel) {
        const hasPendingPayment = invoices.some(invoice =>
            Array.isArray(invoice.payments) &&
            invoice.payments.some(payment => payment.status === "pending")
        );

        const show = hasPendingPayment && active?.status !== "paid";

        verificationPanel.hidden = !show;
        verificationPanel.innerHTML = show
            ? `<div class="invoice-panel-title">Payment Verification</div><p class="invoice-help">Review the customer's payment proof above. Confirming the payment updates the invoice, and the service request is completed according to the payment verification result.</p>`
            : "";
    }

    updateInvoiceFormState(data);
    bindInvoicePaymentActions();
}

function updateInvoiceFormState(data) {
    const active = getActiveInvoice(data);

    const invoiceUploadPanel = $("#invoiceUploadPanel");
    const paymentPanel = $("#paymentPanel");
    const uploadPaymentButton = $("#uploadPaymentProofButton");

    // Invoice upload: shown only while there is no active (non-cancelled) invoice.
    if (invoiceUploadPanel) invoiceUploadPanel.hidden = Boolean(active);

    // Payment proof upload: needs an active invoice that is not yet paid.
    const paymentClosed = !active || active.status === "paid";

    if (paymentPanel) paymentPanel.hidden = paymentClosed;
    if (uploadPaymentButton) uploadPaymentButton.disabled = paymentClosed;
}

function showInvoiceMessage(id, message, error = false) {
    const element = $(`#${id}`);
    if (!element) return;

    element.textContent = message;
    element.className = `invoice-message ${error ? "error" : "success"}`;
    element.hidden = false;
}



/* =========================================================
   ORIGINAL QUOTATION HISTORY
   Each upload creates a new record and never changes the
   request status, assignment, or technician progress.
========================================================= */

function showOriginalQuotationMessage(message, error = false) {
    const element = $("#originalQuotationMessage");
    if (!element) return;
    element.textContent = message;
    element.className = `invoice-message ${error ? "error" : "success"}`;
    element.hidden = false;
}

async function loadOriginalQuotationHistory() {
    const container = $("#quotationHistory");
    const requestId = getRequestId();
    if (!container || !requestId || !getToken()) return;

    try {
        const response = await fetch(
            `${API_BASE}/quotations/request/${encodeURIComponent(requestId)}`,
            { headers: { Authorization: `Bearer ${getToken()}` } }
        );
        const result = await parseResponse(response);
        const quotations = Array.isArray(result.data) ? result.data : [];

        if (!quotations.length) {
            container.innerHTML = `<div class="empty-state">No original quotation has been uploaded for this request.</div>`;
            return;
        }

        container.innerHTML = quotations.map((quotation, index) => {
            const fileUrl = resolveFileUrl(quotation.quotation_file_url);
            const link = fileUrl
                ? `<div class="invoice-actions"><a class="invoice-link" href="${escapeHtml(fileUrl)}" target="_blank" rel="noopener noreferrer">View Quotation PDF</a></div>`
                : `<div class="empty-state">No PDF link is available for this record.</div>`;
            const proofUrl = resolveFileUrl(quotation.payment_proof_url);
            const proofLink = proofUrl
                ? `<div class="invoice-actions"><a class="invoice-link" href="${escapeHtml(proofUrl)}" target="_blank" rel="noopener noreferrer">View Customer Payment Proof</a></div>`
                : `<div class="empty-state">No customer payment proof has been uploaded for this quotation.</div>`;
            const metadata = [
                metaItem("Uploaded", formatDate(quotation.created_at)),
                metaItem("Uploaded By", quotation.created_by_name || "—"),
                metaItem("Approval", formatLabel(quotation.approval_status || quotation.status || "draft")),
                metaItem("Revision", quotation.revision_number || (quotations.length - index))
            ].join("");
            const proofMetadata = [
                metaItem("Payment Status", formatPaymentStatus(quotation.payment_status || "unpaid")),
                quotation.payment_proof_name ? metaItem("Proof File", quotation.payment_proof_name) : "",
                quotation.payment_proof_uploaded_at ? metaItem("Proof Uploaded", formatDate(quotation.payment_proof_uploaded_at)) : ""
            ].join("");
            const notes = quotation.notes
                ? `<p class="invoice-help">${escapeHtml(quotation.notes)}</p>`
                : "";
            return `<div class="invoice-card"><div class="invoice-card-header"><div><h3>${escapeHtml(quotation.quotation_number || "Original Quotation")}</h3><small>Quotation history record ${quotations.length - index}</small></div><span class="invoice-status">${escapeHtml(formatLabel(quotation.status || "draft"))}</span></div><div class="invoice-meta-grid">${metadata}</div>${notes}${link}<div class="payment-list"><div class="payment-list-title">Customer Payment Proof</div><div class="invoice-meta-grid">${proofMetadata}</div>${proofLink}</div></div>`;
        }).join("");
    } catch (error) {
        console.error("Load quotation history error:", error);
        container.innerHTML = `<div class="empty-state">${escapeHtml(error.message || "Unable to load quotation history.")}</div>`;
        if (handleAuthError(error)) return;
    }
}

async function uploadOriginalQuotation() {
    const requestId = getRequestId();
    const fileInput = $("#originalQuotationFile");
    const notesInput = $("#originalQuotationNotes");
    const button = $("#uploadOriginalQuotationButton");
    const file = fileInput?.files?.[0];

    if (!requestId) return showOriginalQuotationMessage("Request ID is missing.", true);
    if (!file) return showOriginalQuotationMessage("Please select a quotation PDF.", true);
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
        return showOriginalQuotationMessage("Quotation must be a PDF file.", true);
    }
    if (file.size > 10 * 1024 * 1024) {
        return showOriginalQuotationMessage("File is too large. Maximum size is 10 MB.", true);
    }
    if (!window.confirm("Upload this quotation as a new history record?\n\nThe request status and technician progress will not be changed.")) return;

    const form = new FormData();
    form.append("request_id", requestId);
    form.append("notes", notesInput?.value?.trim() || "");
    form.append("quotation_file", file);

    if (button) button.disabled = true;
    showOriginalQuotationMessage("Uploading quotation...");
    try {
        const response = await fetch(`${API_BASE}/quotations`, {
            method: "POST",
            headers: { Authorization: `Bearer ${getToken()}` },
            body: form
        });
        const result = await parseResponse(response);
        if (fileInput) fileInput.value = "";
        if (notesInput) notesInput.value = "";
        await loadOriginalQuotationHistory();
        showOriginalQuotationMessage(result.message || "Quotation uploaded and added to history.");
    } catch (error) {
        console.error("Upload original quotation error:", error);
        showOriginalQuotationMessage(error.message || "Unable to upload quotation.", true);
        if (handleAuthError(error)) return;
    } finally {
        if (button) button.disabled = false;
    }
}

/* =========================================================
   UPLOAD FINAL INVOICE
========================================================= */

async function uploadInvoice() {
    const requestId = getRequestId();
    const fileInput = $("#invoiceFile");
    const file = fileInput?.files?.[0];
    const button = $("#uploadInvoiceButton");

    if (!requestId) {
        showInvoiceMessage("invoiceUploadMessage", "Request ID is missing.", true);
        return;
    }

    if (!file) {
        showInvoiceMessage("invoiceUploadMessage", "Please select the final invoice PDF.", true);
        return;
    }

    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

    if (!isPdf) {
        showInvoiceMessage("invoiceUploadMessage", "Final invoice must be a PDF file.", true);
        return;
    }

    if (file.size > 10 * 1024 * 1024) {
        showInvoiceMessage("invoiceUploadMessage", "File is too large. Maximum size is 10 MB.", true);
        return;
    }

    const confirmed = window.confirm(
        "Upload this final invoice PDF?\n\n" +
        "The invoice amount is already contained inside the PDF. " +
        "No amount entry is required."
    );

    if (!confirmed) return;

    // Only the PDF is uploaded. Admin does not enter an amount.
    const form = new FormData();
    form.append("invoice_file", file);

    try {
        if (button) {
            button.disabled = true;
            button.textContent = "Uploading...";
        }

        showInvoiceMessage("invoiceUploadMessage", "Uploading final invoice...");

        const response = await fetch(
            `${API_BASE}/invoices/request/${encodeURIComponent(requestId)}`,
            {
                method: "POST",
                headers: { Authorization: `Bearer ${getToken()}` },
                body: form
            }
        );

        const result = await parseResponse(response);

        if (fileInput) fileInput.value = "";

        await loadRequest({ silent: true });

        showInvoiceMessage(
            "invoiceUploadMessage",
            result.message || "Final invoice uploaded successfully."
        );

    } catch (error) {
        console.error("Upload invoice error:", error);
        if (handleAuthError(error)) return;

        showInvoiceMessage(
            "invoiceUploadMessage",
            error.message || "Unable to upload final invoice.",
            true
        );

    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = "Upload Final Invoice";
        }
    }
}


/* =========================================================
   UPLOAD PAYMENT PROOF
========================================================= */

async function uploadInvoicePaymentProof() {
    const invoice = getActiveInvoice(requestData);
    const fileInput = $("#paymentProofFile");
    const file = fileInput?.files?.[0];
    const button = $("#uploadPaymentProofButton");

    if (!invoice) {
        showInvoiceMessage("paymentUploadMessage", "Upload a final invoice first.", true);
        return;
    }

    if (!file) {
        showInvoiceMessage("paymentUploadMessage", "Please select the customer's payment proof.", true);
        return;
    }

    if (file.size > 10 * 1024 * 1024) {
        showInvoiceMessage("paymentUploadMessage", "File is too large. Maximum size is 10 MB.", true);
        return;
    }

    const confirmed = window.confirm(
        "Upload this payment proof?\n\n" +
        "No payment amount or payment method is required."
    );

    if (!confirmed) return;

    // Only the proof file is uploaded. No amount, no payment method.
    const form = new FormData();
    form.append("payment_proof", file);

    try {
        if (button) {
            button.disabled = true;
            button.textContent = "Uploading...";
        }

        showInvoiceMessage("paymentUploadMessage", "Uploading payment proof...");

        const response = await fetch(
            `${API_BASE}/invoices/${encodeURIComponent(invoice.id)}/payment-proof`,
            {
                method: "POST",
                headers: { Authorization: `Bearer ${getToken()}` },
                body: form
            }
        );

        const result = await parseResponse(response);

        if (fileInput) fileInput.value = "";

        await loadRequest({ silent: true });

        showInvoiceMessage(
            "paymentUploadMessage",
            result.message || "Payment proof uploaded successfully."
        );

    } catch (error) {
        console.error("Upload payment proof error:", error);
        if (handleAuthError(error)) return;

        showInvoiceMessage(
            "paymentUploadMessage",
            error.message || "Unable to upload payment proof.",
            true
        );

    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = "Upload Payment Proof";
        }
    }
}


/* =========================================================
   VERIFY / REJECT PAYMENT
========================================================= */

function bindInvoicePaymentActions() {
    document.querySelectorAll("[data-verify-payment]").forEach(button => {
        button.onclick = () => verifyInvoicePayment(button.dataset.verifyPayment, "approve");
    });

    document.querySelectorAll("[data-reject-payment]").forEach(button => {
        button.onclick = () => verifyInvoicePayment(button.dataset.rejectPayment, "reject");
    });
}

async function verifyInvoicePayment(paymentId, action) {
    let remarks = "";

    if (action === "reject") {
        const input = window.prompt("Enter the reason for rejecting this payment proof:");

        // Cancel (null) or empty reason → stop.
        if (input === null || !input.trim()) return;
        remarks = input.trim();

    } else {
        const input = window.prompt("Optional verification remark:", "Payment verified.");

        // Cancel (null) must NOT approve the payment.
        if (input === null) return;
        remarks = input.trim();
    }

    const confirmed = window.confirm(
        action === "approve" ? "Confirm this payment proof?" : "Reject this payment proof?"
    );

    if (!confirmed) return;

    try {
        const response = await fetch(
            `${API_BASE}/invoices/payments/${encodeURIComponent(paymentId)}/verify`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${getToken()}`
                },
                body: JSON.stringify({ action, remarks: remarks || null })
            }
        );

        const result = await parseResponse(response);

        await loadRequest({ silent: true });
        alert(result.message || "Payment updated successfully.");

    } catch (error) {
        console.error("Verify invoice payment error:", error);
        if (handleAuthError(error)) return;
        alert(error.message || "Unable to update payment.");
    }
}


/* =========================================================
   REQUEST STATUS
   The backend status is the single source of truth: the
   header badge, the status card and the dropdown all show
   data.status.
========================================================= */

function renderStatus(data) {
    const status = data.status || "pending";
    selectedStatus = status;

    const currentBadge = $("#currentStatusBadge");

    if (currentBadge) {
        currentBadge.textContent = formatStatus(status);
        currentBadge.className = `status-current-value status-badge ${statusClass(status)}`;
    }

    const select = $("#requestStatus");
    if (!select) return;

    // Reset first, so options disabled by an earlier render don't stay disabled.
    Array.from(select.options).forEach(option => {
        option.disabled = false;
        option.title = "";
    });

    select.value = status;

    const hasPaidInvoice =
        Array.isArray(data.invoices) &&
        data.invoices.some(invoice => invoice.status === "paid");

    const completedOption = select.querySelector('option[value="completed"]');
    const awaitingPaymentOption = select.querySelector('option[value="awaiting_payment"]');

    if (completedOption) {
        completedOption.disabled = !hasPaidInvoice && status !== "completed";

        if (completedOption.disabled) {
            completedOption.title =
                "Complete the service request only after the final invoice payment has been verified.";
        }
    }

    if (awaitingPaymentOption) {
        awaitingPaymentOption.disabled = status === "completed" || status === "cancelled";
    }

    // A completed request cannot be moved backwards manually.
    if (status === "completed") {
        Array.from(select.options).forEach(option => {
            if (option.value !== "completed") option.disabled = true;
        });
    }
}

function setupStatusSelect() {
    const select = $("#requestStatus");
    if (!select) return;

    select.addEventListener("change", () => {
        selectedStatus = select.value;

        const currentBadge = $("#currentStatusBadge");

        if (currentBadge) {
            currentBadge.textContent = formatStatus(selectedStatus);
            currentBadge.className =
                `status-current-value status-badge ${statusClass(selectedStatus)}`;
        }
    });
}


/* =========================================================
   TECHNICIANS
========================================================= */

function formatTechnicianLabel(technician) {
    if (!technician) return "No technician assigned";

    const name = technician.name || "";
    const email = technician.email || "";

    if (name && email) return `${name} — ${email}`;
    return name || email || "Technician";
}

/* The technician list is fetched once and reused on every re-render. */
async function fetchTechnicians() {
    if (techniciansCache) return techniciansCache;

    const response = await fetch(
        `${API_BASE}/admin/technicians`,
        { method: "GET", headers: { Authorization: `Bearer ${getToken()}` } }
    );

    const result = await parseResponse(response);
    techniciansCache = Array.isArray(result.data) ? result.data : [];

    return techniciansCache;
}

function addTechnicianOption(select, id, label) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    select.appendChild(option);
}

async function loadTechnicians(data = requestData) {
    const select = $("#technicianSelect");
    if (!select) return;

    try {
        select.disabled = true;

        if (!techniciansCache) {
            select.innerHTML = `<option value="">Loading technicians...</option>`;
        }

        const technicians = await fetchTechnicians();

        const current = data?.technician || null;
        const currentId = current?.id || data?.technician_id || "";

        select.innerHTML = "";
        addTechnicianOption(select, "", "No technician assigned");

        technicians.forEach(technician => {
            addTechnicianOption(select, technician.id, formatTechnicianLabel(technician));
        });

        // If the assigned technician is missing from the list, keep them selectable
        // so the current assignment is shown correctly.
        if (currentId && !technicians.some(t => String(t.id) === String(currentId))) {
            addTechnicianOption(
                select,
                currentId,
                current ? formatTechnicianLabel(current) : "Currently assigned technician"
            );
        }

        select.value = currentId || "";
        select.disabled = false;

        updateTechnicianDisplay();

    } catch (error) {
        console.error("Unable to load technicians:", error);
        if (handleAuthError(error)) return;

        select.innerHTML = `<option value="">Unable to load technicians</option>`;
        select.disabled = false;
    }
}

function updateTechnicianDisplay() {
    const select = $("#technicianSelect");
    const currentName = $("#currentTechnicianName");

    if (!select || !currentName) return;

    const selectedOption = select.options[select.selectedIndex];

    currentName.textContent =
        !select.value || !selectedOption
            ? "No technician assigned"
            : selectedOption.textContent;
}

function getSelectedEstimatedDuration() {
    const select = $("#estimatedDuration");
    if (!select?.value) return null;

    if (select.value === "custom") {
        const value = Number($("#customEstimatedDuration")?.value);
        return Number.isInteger(value) && value >= 1 && value <= 365
            ? { value, unit: "day" }
            : null;
    }

    const [rawValue, unit] = select.value.split(":");
    const value = Number(rawValue);
    return Number.isInteger(value) && value > 0 && ["day", "week", "month"].includes(unit)
        ? { value, unit }
        : null;
}

function calculateEstimatedCompletionDate(startDate, duration) {
    const match = String(startDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match || !duration) return "";

    const year = Number(match[1]);
    const monthIndex = Number(match[2]) - 1;
    const day = Number(match[3]);
    let date;

    if (duration.unit === "month") {
        const targetMonth = new Date(Date.UTC(year, monthIndex + duration.value, 1));
        const targetLastDay = new Date(Date.UTC(
            targetMonth.getUTCFullYear(),
            targetMonth.getUTCMonth() + 1,
            0
        )).getUTCDate();
        date = new Date(Date.UTC(
            targetMonth.getUTCFullYear(),
            targetMonth.getUTCMonth(),
            Math.min(day, targetLastDay)
        ));
    } else {
        date = new Date(Date.UTC(year, monthIndex, day));
        date.setUTCDate(date.getUTCDate() + duration.value * (duration.unit === "week" ? 7 : 1));
    }

    return date.toISOString().slice(0, 10);
}

function formatEstimatedCompletionDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return "";
    return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
        .toLocaleDateString("en-MY", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function updateEstimatedCompletionPreview() {
    const scheduledDate = $("#scheduledDate")?.value || "";
    const durationSelect = $("#estimatedDuration");
    const customGroup = $("#customEstimatedDurationGroup");
    const dateDisplay = $("#estimatedCompletionDateDisplay");
    const durationSummary = $("#estimatedDurationSummary");
    const duration = getSelectedEstimatedDuration();

    if (customGroup) customGroup.hidden = durationSelect?.value !== "custom";
    if (!dateDisplay || !durationSummary) return;

    if (!scheduledDate) {
        dateDisplay.textContent = "Choose a scheduled date";
        durationSummary.textContent = "The estimate starts from the scheduled service date.";
        return;
    }

    if (!duration) {
        dateDisplay.textContent = "Choose an estimated duration";
        durationSummary.textContent = "Select a duration to calculate the target date.";
        return;
    }

    const estimatedDate = calculateEstimatedCompletionDate(scheduledDate, duration);
    const unitLabel = duration.unit === "day"
        ? (duration.value === 1 ? "day" : "days")
        : (duration.value === 1 ? duration.unit : `${duration.unit}s`);

    dateDisplay.textContent = formatEstimatedCompletionDate(estimatedDate);
    durationSummary.textContent = `${duration.value} ${unitLabel} after the scheduled date`;
}

function renderAssignment(data) {
    const technicianSelect = $("#technicianSelect");
    const scheduledDate = $("#scheduledDate");
    const scheduledTime = $("#scheduledTime");
    const estimatedDuration = $("#estimatedDuration");
    const customEstimatedDuration = $("#customEstimatedDuration");
    const currentName = $("#currentTechnicianName");

    if (!technicianSelect) return;

    const technician = data?.technician || null;
    const technicianId = technician?.id || data?.technician_id || "";

    technicianSelect.value = technicianId;

    // Same label format as the dropdown, so the name doesn't change on load.
    if (currentName) {
        currentName.textContent = technician
            ? formatTechnicianLabel(technician)
            : "No technician assigned";
    }

    if (scheduledDate) scheduledDate.value = toDateInputValue(data?.scheduled_date || data?.schedule?.date);
    if (scheduledTime) scheduledTime.value = toTimeInputValue(data?.scheduled_time || data?.schedule?.time);

    if (estimatedDuration) {
        const durationValue = Number(data?.estimated_duration_value || 0);
        const durationUnit = String(data?.estimated_duration_unit || "").toLowerCase();
        const savedSelection = durationValue && durationUnit
            ? `${durationValue}:${durationUnit}`
            : "";

        if (Array.from(estimatedDuration.options).some(option => option.value === savedSelection)) {
            estimatedDuration.value = savedSelection;
        } else if (durationValue && durationUnit) {
            estimatedDuration.value = "custom";
            if (customEstimatedDuration) customEstimatedDuration.value = durationValue;
        } else {
            estimatedDuration.value = "";
            if (customEstimatedDuration) customEstimatedDuration.value = "";
        }
    }

    updateEstimatedCompletionPreview();

    if (techniciansCache) updateTechnicianDisplay();
}

function showAssignmentMessage(text, type = "") {
    const message = $("#technicianAssignmentMessage");
    if (!message) return;

    message.hidden = false;
    message.className = `assignment-message${type ? ` ${type}` : ""}`;
    message.textContent = text;
}


/* =========================================================
   SAVE TECHNICIAN ASSIGNMENT
========================================================= */

async function saveTechnicianAssignment() {
    if (!requestData) {
        alert("Request information has not loaded yet.");
        return;
    }

    const requestId = getRequestId();

    if (!requestId) {
        alert("Request ID is missing.");
        return;
    }

    if (!getToken()) {
        redirectToLogin();
        return;
    }

    const technicianSelect = $("#technicianSelect");
    const scheduledDate = $("#scheduledDate");
    const scheduledTime = $("#scheduledTime");
    const estimatedDurationSelect = $("#estimatedDuration");
    const button = $("#saveTechnicianButton");

    if (!technicianSelect) return;

    // If the list never loaded, the dropdown is empty and saving would
    // wrongly remove the current technician.
    if (!techniciansCache) {
        alert("The technician list has not loaded. Please refresh the page and try again.");
        return;
    }

    const technicianId = technicianSelect.value || null;
    const dateValue = scheduledDate?.value || "";
    const timeValue = scheduledTime?.value || "";
    const estimatedDuration = getSelectedEstimatedDuration();

    if (technicianId && !dateValue) {
        alert("Scheduled date is required when assigning a technician.");
        scheduledDate?.focus();
        return;
    }

    if (technicianId && estimatedDurationSelect?.value === "custom" && !estimatedDuration) {
        alert("Enter an estimated duration between 1 and 365 days.");
        $("#customEstimatedDuration")?.focus();
        return;
    }

    if (technicianId && !estimatedDuration) {
        alert("Select an estimated completion time before assigning the technician.");
        estimatedDurationSelect?.focus();
        return;
    }

    const estimatedCompletionDate = technicianId
        ? calculateEstimatedCompletionDate(dateValue, estimatedDuration)
        : "";

    const technicianName = technicianId
        ? (technicianSelect.selectedOptions?.[0]?.textContent || "Selected technician")
        : "No technician assigned";

    const confirmed = window.confirm(
        "Confirm technician assignment?\n\n" +
        `Technician: ${technicianName}\n` +
        `Scheduled Date: ${dateValue || "Not scheduled"}\n` +
        `Scheduled Time: ${timeValue || "Not specified"}\n` +
        `Estimated Completion: ${estimatedCompletionDate ? formatEstimatedCompletionDate(estimatedCompletionDate) : "Not set"}`
    );

    if (!confirmed) return;

    /*
     * Status rules:
     *  - Assigning from Pending/Assigned → Assigned.
     *  - Any later stage (in progress, waiting parts, awaiting payment ...)
     *    keeps its current status.
     *  - Removing the technician from an Assigned job → back to Pending.
     */
    const currentStatus = requestData.status;
    let nextStatus = currentStatus;

    if (technicianId) {
        if (currentStatus === "pending" || currentStatus === "assigned") {
            nextStatus = "assigned";
        }
    } else if (currentStatus === "assigned") {
        nextStatus = "pending";
    }

    let savedLabel = null;

    try {
        if (button) {
            button.disabled = true;
            button.textContent = "Saving...";
        }

        showAssignmentMessage("Saving technician assignment...");

        const response = await fetch(
            `${API_BASE}/admin/requests/${encodeURIComponent(requestId)}`,
            {
                method: "PUT",
                headers: {
                    Authorization: `Bearer ${getToken()}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    technician_id: technicianId,
                    scheduled_date: dateValue || null,
                    scheduled_time: timeValue || null,
                    estimated_duration_value: technicianId ? estimatedDuration.value : null,
                    estimated_duration_unit: technicianId ? estimatedDuration.unit : null,
                    status: nextStatus
                })
            }
        );

        await parseResponse(response);
        await loadRequest({ silent: true });

        showAssignmentMessage(
            technicianId
                ? "Technician assigned and schedule saved successfully."
                : "Technician assignment removed.",
            "success"
        );

        savedLabel = technicianId ? "Technician Assigned ✓" : "Assignment Removed ✓";

    } catch (error) {
        console.error("Save technician assignment error:", error);
        if (handleAuthError(error)) return;

        showAssignmentMessage(error.message || "Unable to save technician assignment.", "error");
        alert(error.message || "Unable to save technician assignment.");

    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = savedLabel || "Assign Technician";

            if (savedLabel) {
                setTimeout(() => { button.textContent = "Assign Technician"; }, 1500);
            }
        }
    }
}


/* =========================================================
   SAVE REQUEST STATUS
   Sends ONLY the status. Technician changes go through the
   separate "Assign Technician" button, so changing the status
   can never remove or change the technician by accident.
========================================================= */

async function saveChanges() {
    if (!requestData) {
        alert("Request information has not loaded yet.");
        return;
    }

    const requestId = getRequestId();

    if (!requestId) {
        alert("Request ID is missing.");
        return;
    }

    if (!getToken()) {
        redirectToLogin();
        return;
    }

    const status = selectedStatus || requestData.status || "pending";

    const hasPaidInvoice =
        Array.isArray(requestData.invoices) &&
        requestData.invoices.some(invoice => invoice.status === "paid");

    // Completed is only allowed after payment verification.
    if (status === "completed" && !hasPaidInvoice) {
        alert(
            "This service request cannot be marked as Completed until the final invoice payment has been verified."
        );
        return;
    }

    const confirmed = window.confirm(
        "Save this status change?\n\n" +
        `Status: ${formatStatus(status)}`
    );

    if (!confirmed) return;

    const button = $("#saveButton");

    try {
        if (button) {
            button.disabled = true;
            button.textContent = "Saving...";
        }

        const response = await fetch(
            `${API_BASE}/admin/requests/${encodeURIComponent(requestId)}`,
            {
                method: "PUT",
                headers: {
                    Authorization: `Bearer ${getToken()}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ status })
            }
        );

        const result = await parseResponse(response);

        await loadRequest({ silent: true });
        alert(result.message || "Changes saved successfully.");

    } catch (error) {
        console.error("Save request error:", error);
        if (handleAuthError(error)) return;
        alert(error.message || "Unable to save changes.");

    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = "Save Changes";
        }
    }
}


/* =========================================================
   META
========================================================= */

function renderMeta(data) {
    const created = $("#createdAt");
    const updated = $("#updatedAt");
    const completed = $("#completedAt");

    if (created) created.textContent = formatDate(data.created_at);
    if (updated) updated.textContent = formatDate(data.updated_at);
    if (completed) completed.textContent = formatDate(data.completed_at);
}


/* =========================================================
   LOGOUT / ADMIN INFO
========================================================= */

function logout() {
    clearSession();
    redirectToLogin();
}

function loadAdminInfo() {
    try {
        const raw = localStorage.getItem("securepro_admin_user");
        if (!raw) return;

        const name = JSON.parse(raw).name || "Admin";

        const sidebar = $("#sidebarAdminName");
        const topbar = $("#topbarAdminName");

        if (sidebar) sidebar.textContent = name;
        if (topbar) topbar.textContent = name;

    } catch (error) {
        console.warn("Unable to load admin information:", error);
    }
}


/* =========================================================
   INITIALIZATION
========================================================= */

document.addEventListener("DOMContentLoaded", () => {
    if (!requireToken()) return;

    loadAdminInfo();
    setupStatusSelect();

    $("#saveButton")?.addEventListener("click", saveChanges);
    $("#saveFilledByButton")?.addEventListener("click", saveFilledBy);
    $("#logoutButton")?.addEventListener("click", logout);
    $("#uploadInvoiceButton")?.addEventListener("click", uploadInvoice);
    $("#uploadOriginalQuotationButton")?.addEventListener("click", uploadOriginalQuotation);
    $("#uploadPaymentProofButton")?.addEventListener("click", uploadInvoicePaymentProof);
    $("#saveTechnicianButton")?.addEventListener("click", saveTechnicianAssignment);
    $("#technicianSelect")?.addEventListener("change", updateTechnicianDisplay);
    $("#scheduledDate")?.addEventListener("input", updateEstimatedCompletionPreview);
    $("#estimatedDuration")?.addEventListener("change", updateEstimatedCompletionPreview);
    $("#customEstimatedDuration")?.addEventListener("input", updateEstimatedCompletionPreview);

    loadRequest();
});
