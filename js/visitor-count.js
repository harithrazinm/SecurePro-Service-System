(() => {
    if (navigator.doNotTrack === "1" || navigator.globalPrivacyControl) return;
    const uuid = () => crypto.randomUUID();
    try {
        const api = ["localhost", "127.0.0.1"].includes(location.hostname) ? "http://localhost:5001/api" : "/api";
        const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
        let daily = (localStorage.getItem("sopro_visit_day") || "").split("|");
        if (daily[0] !== day || !daily[1]) {
            daily = [day, uuid()];
            localStorage.setItem("sopro_visit_day", daily.join("|"));
        }
        let visitorId = localStorage.getItem("sopro_visitor_id");
        if (!visitorId) { visitorId = uuid(); localStorage.setItem("sopro_visitor_id", visitorId); }
        let sessionId = sessionStorage.getItem("sopro_session_id");
        if (!sessionId) { sessionId = uuid(); sessionStorage.setItem("sopro_session_id", sessionId); }
        const base = {id:daily[1], visitorId, sessionId};
        const send = (payload = {}) => fetch(api + "/visitor-activity", {method:"POST", credentials:"omit", keepalive:true,
            headers:{"Content-Type":"application/json"}, body:JSON.stringify({...base,...payload})}).catch(() => {});
        send();
        window.addEventListener("pagehide", () => send({action:"heartbeat"}));
        window.setInterval(() => send({action:"heartbeat"}), 60000);
    } catch { /* Analytics must never interrupt customer workflows. */ }
})();
