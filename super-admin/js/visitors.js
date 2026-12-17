const api = ["localhost", "127.0.0.1"].includes(location.hostname) ? "http://localhost:5001/api" : "/api";
const notice = document.getElementById("notice"), refresh = document.getElementById("refresh"), period = document.getElementById("period");
let latestData, latestQuery = "";
const fmt = new Intl.NumberFormat("en-MY");
const todayMalaysia = () => new Date(Date.now()+8*3600000).toISOString().slice(0,10);
function logout() { localStorage.removeItem("securepro_super_admin_token"); localStorage.removeItem("securepro_super_admin_user"); location.replace("login.html"); }
document.getElementById("logoutButton").onclick = logout;
function queryForPeriod() {
    const selected = period.querySelector(":checked").value;
    const to = todayMalaysia();
    const days = selected === "today" ? 1 : selected === "week" ? 7 : selected === "month" ? 30 : 365;
    const start = new Date(Date.now()+8*3600000-(days-1)*86400000).toISOString().slice(0,10);
    return {from:start,to};
}
function makeQuery(range) { return new URLSearchParams({from:range.from,to:range.to}).toString(); }
period.onchange = load;
async function load() {
    const token = localStorage.getItem("securepro_super_admin_token");
    if (!token) return logout();
    const range = queryForPeriod();
    latestQuery = makeQuery(range); refresh.disabled = true;
    try {
        const response = await fetch(`${api}/super-admin/visitor-activity?${latestQuery}`, {headers:{Authorization:"Bearer "+token}});
        if ([401,403].includes(response.status)) return logout();
        if (!response.ok) throw Error();
        latestData = await response.json(); render(latestData, range);
    } catch { notice.textContent = "Could not load analytics. Confirm the visitor analytics migration is applied, then try again."; }
    finally { refresh.disabled = false; }
}
function render(data, range) {
    const selected=period.querySelector(":checked").value;
    const labels={today:"Today",week:"Last 7 days",month:"Last 30 days",year:"Last 12 months"};
    document.getElementById("periodLabel").textContent=labels[selected];
    const monthly=selected==="year";
    document.getElementById("breakdown").textContent=monthly?"Visits by month":"Visits by day";
    document.getElementById("unit").textContent=monthly?"Month":"Day";
    const days=monthly?visitorPeriod(data.days||[],"year",Date.now()):selected==="week"?visitorPeriod(data.days||[],"week",Date.now()):selected==="month"?visitorPeriod(data.days||[],"month",Date.now()):(data.days||[]).map(r=>({date:new Date(`${r.day}T00:00:00Z`),visitors:Number(r.visitors)}));
    const body=document.getElementById("days"); body.replaceChildren();
    const dateFormat=new Intl.DateTimeFormat("en-MY",monthly?{month:"short",year:"numeric",timeZone:"UTC"}:{day:"numeric",month:"short",timeZone:"UTC"});
    for (const d of days) { const row=body.insertRow(); row.insertCell().textContent=dateFormat.format(d.date); row.insertCell().textContent=fmt.format(d.visitors); }
    const visitCount=days.reduce((total,item)=>total+Number(item.visitors||0),0);
    document.getElementById("visitorTotal").textContent=fmt.format(visitCount);
    notice.textContent=visitCount?"":"No visits recorded for this period.";
    drawChart(days);
}
function drawChart(days) {
    const canvas=document.getElementById("trafficChart"), rect=canvas.getBoundingClientRect(), ratio=window.devicePixelRatio||1;
    canvas.width=Math.max(320,rect.width*ratio); canvas.height=260*ratio;
    const c=canvas.getContext("2d"); c.scale(ratio,ratio); const w=canvas.width/ratio,h=260,pad=32;
    c.clearRect(0,0,w,h); c.font="12px system-ui"; c.fillStyle="#71849a"; c.strokeStyle="#e5edf4"; c.lineWidth=1;
    for(let i=0;i<4;i++){const y=pad+i*(h-pad*2)/3;c.beginPath();c.moveTo(pad,y);c.lineTo(w-pad,y);c.stroke();}
    const peak=Math.max(1,...days.map(d=>d.visitors));
    if (days.length) {
        const xAt=i=>pad+(w-pad*2)*(days.length<2?.5:i/(days.length-1));
        const yAt=d=>h-pad-(Number(d.visitors||0)/peak)*(h-pad*2);
        const fill=c.createLinearGradient(0,pad,0,h-pad); fill.addColorStop(0,"rgba(8,126,120,.22)"); fill.addColorStop(1,"rgba(8,126,120,0)");
        c.beginPath(); days.forEach((d,i)=>{i?c.lineTo(xAt(i),yAt(d)):c.moveTo(xAt(i),yAt(d))});
        c.lineTo(xAt(days.length-1),h-pad);c.lineTo(xAt(0),h-pad);c.closePath();c.fillStyle=fill;c.fill();
        c.beginPath();c.strokeStyle="#087e78";c.lineWidth=3;c.lineJoin="round";days.forEach((d,i)=>{i?c.lineTo(xAt(i),yAt(d)):c.moveTo(xAt(i),yAt(d))});c.stroke();
        days.forEach((d,i)=>{c.beginPath();c.arc(xAt(i),yAt(d),3.5,0,Math.PI*2);c.fillStyle="#fff";c.fill();c.lineWidth=2;c.strokeStyle="#087e78";c.stroke();});
    }
    c.fillStyle="#087e78";c.fillRect(pad,h-16,10,3);c.fillStyle="#52667c";c.fillText("Visits",pad+15,h-11);
}
refresh.onclick=load;
window.addEventListener("resize",()=>{if(latestData)render(latestData,queryForPeriod());});
load(); window.setInterval(load,60000);
