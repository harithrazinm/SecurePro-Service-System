const visitorApi = ["localhost", "127.0.0.1"].includes(location.hostname) ? "http://localhost:5001/api" : "/api";
const visitorNotice = document.getElementById("notice");
const visitorPeriodFilter = document.getElementById("period");
const visitorNumberFormat = new Intl.NumberFormat("en-MY");
const malaysiaDay = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);

function visitorDateRange() {
    const selected = visitorPeriodFilter.querySelector(":checked").value;
    const dayCount = selected === "today" ? 1 : selected === "week" ? 7 : selected === "month" ? 30 : 365;
    const nowMalaysia = Date.now() + 8 * 3600000;
    const from = new Date(nowMalaysia - (dayCount - 1) * 86400000).toISOString().slice(0, 10);
    return { selected, from, to: malaysiaDay() };
}

async function loadVisitorCount() {
    const token = localStorage.getItem("securepro_super_admin_token");
    if (!token) {
        localStorage.removeItem("securepro_super_admin_user");
        location.replace("login.html");
        return;
    }

    const range = visitorDateRange();
    const params = new URLSearchParams({ from: range.from, to: range.to });
    try {
        const response = await fetch(`${visitorApi}/super-admin/visitor-activity?${params}`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        if ([401, 403].includes(response.status)) {
            localStorage.removeItem("securepro_super_admin_token");
            localStorage.removeItem("securepro_super_admin_user");
            location.replace("login.html");
            return;
        }
        if (!response.ok) throw new Error("Could not load visitor data. Check the visitor analytics database migration, then refresh.");

        const data = await response.json();
        const total = (data.days || []).reduce((sum, day) => sum + Number(day.visitors || 0), 0);
        const labels = { today: "Today", week: "Last 7 days", month: "Last 30 days", year: "Last 12 months" };
        document.getElementById("periodLabel").textContent = labels[range.selected];
        document.getElementById("visitorTotal").textContent = visitorNumberFormat.format(total);
        visitorNotice.textContent = "";
        visitorNotice.hidden = true;
    } catch (error) {
        document.getElementById("visitorTotal").textContent = "—";
        visitorNotice.textContent = error.message || "Could not load visitor data.";
        visitorNotice.hidden = false;
    }
}

visitorPeriodFilter.addEventListener("change", loadVisitorCount);
loadVisitorCount();
window.setInterval(loadVisitorCount, 60000);
