/* AirCargo One SaaS — fast-navigation dashboard (vanilla JS, zero build). */
let TOKEN = sessionStorage.getItem("tok") || "";
let ME = JSON.parse(sessionStorage.getItem("me") || "null");
let CURRENT = "overview";
const NAV = [
  ["overview", "Dashboard"], ["awb", "AWB 600a"], ["shipments", "Shipments"],
  ["stock", "Stock Allocation"], ["flights", "Flights / ULD"], ["filings", "PLACI Filings"],
  ["billing", "CASS / ICH"], ["reports", "Reports"], ["audit", "Audit Trail"], ["admin", "Admin"],
];

async function api(path, opts = {}) {
  const r = await fetch(path, {
    ...opts,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + TOKEN, ...(opts.headers || {}) },
  });
  if (r.status === 401) { logout(); throw new Error("401"); }
  const ct = r.headers.get("content-type") || "";
  return ct.includes("json") ? r.json() : r.text();
}
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function toast(msg, bad) { const t = document.getElementById("toast"); t.textContent = msg; t.className = "toast" + (bad ? " bad" : ""); setTimeout(() => t.classList.add("hidden"), 2600); t.classList.remove("hidden"); }
function badge(s) { const m = { DLV: "b-green", CLEARED: "b-green", DEP: "b-blue", ARR: "b-blue", ISSUED: "b-blue", BKD: "b-gray", RCS: "b-amber", MAN: "b-amber", AVAILABLE: "b-green", QUARANTINED: "b-red", EXHAUSTED: "b-gray", SUBMITTED: "b-amber", PENDING: "b-gray" }; return `<span class="badge ${m[s] || "b-gray"}">${esc(s)}</span>`; }

async function doLogin(e) {
  e.preventDefault();
  const u = lu.value, p = lp.value;
  const r = await fetch("/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: u, password: p }) });
  if (r.status !== 200) { lerr.textContent = "Login failed (" + r.status + ")"; return false; }
  const j = await r.json();
  TOKEN = j.access_token; ME = j;
  sessionStorage.setItem("tok", TOKEN); sessionStorage.setItem("me", JSON.stringify(j));
  boot(); return false;
}
function logout() { sessionStorage.clear(); location.reload(); }

function boot() {
  login.classList.add("hidden"); shell.classList.remove("hidden");
  whoami.innerHTML = `Signed in as <b>${esc(ME.role)}</b> @ ${esc(ME.station)}`;
  nav.innerHTML = NAV.map(([k, t]) => `<a data-k="${k}" onclick="go('${k}')">${t}</a>`).join("");
  document.onkeydown = e => { if (e.key === "F1") { e.preventDefault(); toggleHelp(true); } };
  go("overview");
}

function go(k) {
  CURRENT = k;
  document.querySelectorAll("nav a").forEach(a => a.classList.toggle("on", a.dataset.k === k));
  ({ overview: vOverview, awb: vAwb, shipments: vShip, stock: vStock, flights: vFlights,
     filings: vFilings, billing: vBilling, reports: vReports, audit: vAudit, admin: vAdmin }[k] || vOverview)();
  fetch("/help/" + k, { headers: { Authorization: "Bearer " + TOKEN } }).then(r => r.json()).then(h => {
    if (h.title) { helpTitle.textContent = "Help — " + h.title; helpBody.innerHTML = `<p>${esc(h.body)}</p><ol>${(h.steps || []).map(s => `<li>${esc(s)}</li>`).join("")}</ol>`; }
  }).catch(() => {});
}

async function toggleHelp(on) { helpOverlay.classList.toggle("hidden", !on); }

/* ---------- views ---------- */
async function vOverview() {
  main.innerHTML = "<h2 class='page'>Dashboard</h2><div id='ov'></div>";
  const [pipe, ranges, filings, awbs] = await Promise.all([
    api("/reports/pipeline"), api("/stock/ranges?station=" + ME.station), api("/filings"), api("/awb?limit=100")]);
  const pc = Object.fromEntries(pipe.rows.map(r => [r.status, r.count]));
  const stockLeft = ranges.reduce((s, r) => s + r.remaining, 0);
  const pending = filings.filter(f => f.status !== "CLEARED").length;
  const rev = awbs.reduce((s, a) => s + (a.total_amount || 0), 0);
  ov.innerHTML = `
  <div class="cards">
    <div class="card"><div class="k">AWBs issued</div><div class="v">${awbs.length}</div></div>
    <div class="card"><div class="k">In the air (DEP)</div><div class="v">${pc.DEP || 0}</div></div>
    <div class="card"><div class="k">Delivered</div><div class="v good">${pc.DLV || 0}</div></div>
    <div class="card"><div class="k">Stock left (${esc(ME.station)})</div><div class="v">${stockLeft}</div></div>
    <div class="card"><div class="k">Filings pending</div><div class="v ${pending ? "warn" : "good"}">${pending}</div></div>
    <div class="card"><div class="k">Revenue (recent)</div><div class="v">$${rev.toFixed(0)}</div></div>
  </div>
  <div class="panel"><h3>Latest AWBs</h3><table><tr><th>AWB</th><th>Route</th><th>Station</th><th>Status</th><th>Amount</th></tr>
  ${awbs.slice(0, 8).map(a => `<tr><td>${esc(a.awb_no)}</td><td>${esc(a.origin)}→${esc(a.destination)}</td><td>${esc(a.station)}</td><td>${badge(a.status)}</td><td>$${a.total_amount}</td></tr>`).join("")}
  </table></div>`;
}

async function vAwb() {
  main.innerHTML = `<h2 class='page'>AWB — IATA Resolution 600a</h2>
  <div class="panel"><h3>Issue new AWB (Mod-7 check digit from station stock)</h3>
  <div class="grid4">
    <div class="field"><label>Origin</label><input id="a_org" value="${esc(ME.station)}"></div>
    <div class="field"><label>Destination</label><input id="a_dst" value="LHE"></div>
    <div class="field"><label>Shipper</label><input id="a_sh" value="Gulf Test Trading"></div>
    <div class="field"><label>Consignee</label><input id="a_cn" value="Lahore Imports Ltd"></div>
    <div class="field"><label>Pieces</label><input id="a_pc" type="number" value="2"></div>
    <div class="field"><label>Gross weight kg</label><input id="a_w" type="number" value="100"></div>
    <div class="field"><label>L×W×H cm</label><input id="a_dim" value="120x80x60"></div>
    <div class="field"><label>Description</label><input id="a_ds" value="AIRCRAFT SPARE PARTS"></div>
  </div><p><button class="pri" onclick="issueAwb()">Issue AWB</button>
  <button class="sec" onclick="quoteAwb()">Quote first</button> <span id="a_out" class="mut"></span></p></div>
  <div class="panel"><h3>Recent AWBs</h3><div id="a_list">…</div></div>`;
  const rows = await api("/awb?limit=12");
  a_list.innerHTML = `<table><tr><th>AWB</th><th>Route</th><th>Status</th><th>Chg wt</th><th>Amount</th><th></th></tr>
  ${rows.map(a => `<tr><td>${esc(a.awb_no)}</td><td>${esc(a.origin)}→${esc(a.destination)}</td><td>${badge(a.status)}</td><td>${a.chargeable_weight}</td><td>$${a.total_amount}</td>
  <td><button class="sec" onclick="printAwb('${a.awb_no}')">🖨 Print</button></td></tr>`).join("")}</table>`;
}
function awbBody() {
  const [l, w, h] = (a_dim.value || "0x0x0").split("x").map(Number);
  return { origin: a_org.value.toUpperCase(), destination: a_dst.value.toUpperCase(), station: ME.station,
    shipper: { name: a_sh.value, address: "Al Quoz, Dubai" }, consignee: { name: a_cn.value, address: "City, dest", country: "PK" },
    currency: "USD", wt_val: "PP", handling_information: "KEEP COOL", execution_date: new Date().toISOString().slice(0, 10),
    lines: [{ pieces: +a_pc.value, weight_code: "K", gross_weight: +a_w.value, description: a_ds.value, length_cm: l, width_cm: w, height_cm: h }],
    routing: [{ to: a_dst.value.toUpperCase(), by: "EK" }] };
}
async function quoteAwb() { const q = await api("/rating/quote", { method: "POST", body: JSON.stringify({ origin: a_org.value, destination: a_dst.value, lines: awbBody().lines }) }); a_out.textContent = `Quote: ${q.rate_type} ${q.chargeable_weight}kg → $${q.total}`; }
async function issueAwb() { const j = await api("/awb", { method: "POST", body: JSON.stringify(awbBody()) }); toast("Issued " + j.awb_no + " (CD " + j.check_digit + ")"); vAwb(); }
async function printAwb(no) {
  const html = await api("/print/awb/" + no);
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  window.open(url, "_blank", "width=900,height=1000");
}

async function vShip() {
  main.innerHTML = `<h2 class='page'>Shipments — BKD→FOH→RCS→MAN→DEP→ARR→RCF→NFD→DLV</h2>
  <div class="panel"><div class="row"><input id="s_no" placeholder="AWB number" style="flex:1">
  <button class="pri" onclick="track()">Track</button></div><div id="s_out"></div></div>`;
  if (s_no.value) track();
}
const NEXT = { BKD: ["RCS"], FOH: ["RCS"], RCS: ["MAN"], MAN: ["DEP"], DEP: ["ARR"], ARR: ["RCF"], RCF: ["NFD"], NFD: ["DLV"] };
async function track() {
  const j = await api("/shipments/" + s_no.value.trim());
  s_out.innerHTML = `<p>Status: ${badge(j.status)} at ${esc(j.current_station || "-")} ${j.pod_name ? "· POD: " + esc(j.pod_name) : ""}</p>
  <div class="row" style="margin:8px 0">${(NEXT[j.status] || []).map(n => `<button class="sec" onclick="advance('${n}')">→ ${n}</button>`).join("")}
  ${j.status === "NFD" ? `<input id="pod" placeholder="POD signature name"> <button class="sec" onclick="advance('DLV')">→ DLV</button>` : ""}</div>
  <ol class="timeline">${j.events.map(e => `<li><b>${esc(e.status)}</b> ${esc(e.station)} <span class="t">${esc(e.at)} · FSU: ${esc(e.fsu)}</span></li>`).join("")}</ol>`;
}
async function advance(to) { try { const j = await api(`/shipments/${s_no.value.trim()}/transition`, { method: "POST", body: JSON.stringify({ to, station: ME.station, pod_name: window.pod ? pod.value : undefined }) }); toast(j.status + " ✓ FSU emitted"); track(); } catch (e) { const m = await e.message; } }

async function vStock() {
  main.innerHTML = `<h2 class='page'>AWB Stock Management</h2>
  <div class="panel"><h3>Allocate range (admin)</h3><div class="row">
  <input id="st_id" type="number" placeholder="range id" style="width:120px">
  <input id="st_station" placeholder="station" style="width:100px" value="${esc(ME.station)}">
  <input id="st_agent" placeholder="agent (optional)" style="width:180px">
  <button class="pri" onclick="allocate()">Allocate</button></div></div>
  <div class="panel"><h3>Ranges</h3><div id="st_list">…</div></div>`;
  renderStock();
}
async function renderStock() {
  const rows = await api("/stock/ranges");
  st_list.innerHTML = `<table><tr><th>ID</th><th>Prefix</th><th>Range</th><th>Station</th><th>Agent</th><th>Used</th><th>Remaining</th><th>Status</th></tr>
  ${rows.map(r => `<tr><td>${r.id}</td><td>${esc(r.prefix)}</td><td>${r.start_serial}–${r.end_serial}</td><td>${esc(r.station)}</td><td>${esc(r.agent_name || "-")}</td><td>${r.used}</td><td>${r.remaining}</td><td>${badge(r.status)}</td></tr>`).join("")}</table>`;
}
async function allocate() {
  const j = await api("/stock/allocate", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ range_id: +st_id.value, station: st_station.value.toUpperCase(), agent_name: st_agent.value || null }) });
  toast("Range " + j.id + " → " + j.station); renderStock();
}

async function vFlights() {
  main.innerHTML = `<h2 class='page'>Flights, ULD & NOTOC</h2><div class="panel"><div id="fl_out">…</div></div>`;
  const rows = await api("/flights");
  fl_out.innerHTML = `<table><tr><th>Flight</th><th>Route</th><th>STD</th><th>Type</th><th></th></tr>
  ${rows.map(f => `<tr><td>${esc(f.flight_no)}</td><td>${esc(f.origin)}→${esc(f.destination)}</td><td>${esc(f.std.slice(0, 16).replace("T", " "))}</td><td>${esc(f.aircraft_type || "")}</td>
  <td><button class="sec" onclick="bookFlight(${f.id})">Book AWB…</button> <button class="sec" onclick="printDoc('/print/manifest/${f.id}')">🖨 Manifest</button> <button class="sec" onclick="printDoc('/print/notoc/${f.id}')">🖨 NOTOC</button></td></tr>`).join("")}</table>`;
}
async function bookFlight(id) {
  const no = prompt("AWB number to book:");
  if (!no) return;
  try { const j = await api(`/flights/${id}/book`, { method: "POST", body: JSON.stringify({ awb_no: no.trim() }) }); toast("Booked on " + j.flight); } catch (e) { toast("Booking failed", true); }
}
async function printDoc(path) { const html = await api(path); window.open(URL.createObjectURL(new Blob([html], { type: "text/html" })), "_blank", "width=900,height=1000"); }

async function vFilings() {
  main.innerHTML = `<h2 class='page'>Security Filings — ICS2-EU · PACT-CA · PLACI-UAE · PRE-DICT-UK</h2>
  <div class="panel"><div class="row"><input id="f_no" placeholder="AWB number" style="flex:1"><button class="pri" onclick="loadFiling()">Load</button></div><div id="f_out"></div></div>`;
}
async function loadFiling() {
  const no = f_no.value.trim();
  const fs = await api("/filings?awb_no=" + no);
  f_out.innerHTML = `<p class="mut">Existing filings for ${esc(no)}:</p>
  ${fs.length ? `<table><tr><th>ID</th><th>Regime</th><th>Status</th><th>MRN/UCR</th><th></th></tr>
  ${fs.map(f => `<tr><td>${f.id}</td><td>${esc(f.regime)}</td><td>${badge(f.status)}</td><td>${esc(f.mrn || f.ucr || "-")}</td>
  <td>${f.status !== "CLEARED" ? `<button class="sec" onclick="clearFiling(${f.id})">Simulate CLEAR</button>` : ""}</td></tr>`).join("")}</table>` : "<p class='mut'>None yet.</p>"}
  <h3 style="margin-top:14px">Submit ICS2-EU filing</h3>
  <div class="grid4">
    <div class="field"><label>Consignee EORI</label><input id="e_eori" value="DE123456"></div>
    <div class="field"><label>House waybill</label><input id="e_hwb" value="${esc(no)}"></div>
    <div class="field"><label>Pieces</label><input id="e_pc" value="2"></div>
    <div class="field"><label>Gross weight</label><input id="e_gw" value="100"></div>
    <div class="field"><label>Goods description</label><input id="e_gd" value="SPARE PARTS"></div>
  </div><p><button class="pri" onclick="submitFiling('${no}')">Submit filing</button></p>`;
}
async function submitFiling(no) {
  const j = await api("/filings", { method: "POST", body: JSON.stringify({ awb_no: no, regime: "ICS2-EU", elements: { consignee_eori: e_eori.value, house_waybill: e_hwb.value, pieces: e_pc.value, gross_weight: e_gw.value, goods_description: e_gd.value } }) });
  toast("Filing #" + j.id + " submitted"); loadFiling();
}
async function clearFiling(id) { await api(`/filings/${id}/response`, { method: "POST", body: JSON.stringify({ status: "CLEARED", mrn: "22MRCDB" + Math.floor(Math.random() * 9999) }) }); toast("CLEARED"); loadFiling(); }

async function vBilling() {
  main.innerHTML = `<h2 class='page'>CASS / ICH Billing</h2>
  <div class="panel"><div class="row"><input id="b_per" value="2026-11" style="width:120px">
  <button class="pri" onclick="genCass()">Generate CASS</button>
  <button class="sec" onclick="genIch()">Generate ICH statement</button></div><div id="b_out"></div></div>
  <div class="panel"><h3>CASS agents</h3><div id="b_agents">…</div></div>`;
  const ag = await api("/billing/cass");
  b_agents.innerHTML = `<table><tr><th>Agent</th><th>CASS code</th><th>Station</th><th></th></tr>
  ${ag.map(a => `<tr><td>${esc(a.name)}</td><td>${esc(a.cass_code)}</td><td>${esc(a.station)}</td>
  <td><button class="sec" onclick="printDoc('/print/cass/${a.id}?period=' + b_per.value)">🖨 CASS invoice</button></td></tr>`).join("")}</table>`;
}
async function genCass() { const j = await api("/billing/cass/generate", { method: "POST", body: JSON.stringify({ period: b_per.value }) }); toast("CASS generated for " + j.agents + " agent(s)"); }
async function genIch() { const j = await api("/billing/ich/generate", { method: "POST", body: JSON.stringify({ period: b_per.value }) }); b_out.innerHTML = `<p>ICH net total: <b>$${j.net_total}</b></p><table><tr><th>Carrier</th><th>Owed to us</th><th>We owe</th><th>Net</th></tr>${j.lines.map(l => `<tr><td>${l.carrier}</td><td>$${l.owed_to_us}</td><td>$${l.we_owe}</td><td>$${l.net}</td></tr>`).join("")}</table>`; }

async function vReports() {
  main.innerHTML = `<h2 class='page'>Reports</h2><div class="row">${["bookings", "revenue", "stock_utilization", "pipeline", "dlv_performance", "compliance"].map(n => `<button class="sec" onclick="showReport('${n}')">${n.replace("_", " ")}</button>`).join("")}</div><div id="r_out" style="margin-top:14px"></div>`;
}
async function showReport(n) {
  const j = await api("/reports/" + n);
  const cols = j.rows.length ? Object.keys(j.rows[0]) : [];
  r_out.innerHTML = `<div class="panel"><h3>${esc(n)} <button class="sec" onclick="dlCsv('${n}')">⬇ CSV</button></h3>
  ${j.rows.length ? `<table><tr>${cols.map(c => `<th>${esc(c)}</th>`).join("")}</tr>${j.rows.map(r => `<tr>${cols.map(c => `<td>${esc(r[c])}</td>`).join("")}</tr>`).join("")}</table>` : "<p class='mut'>No rows.</p>"}</div>`;
}
async function dlCsv(n) {
  const r = await fetch(`/reports/export?file=${n}.csv`, { headers: { Authorization: "Bearer " + TOKEN } });
  const b = await r.blob();
  const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = n + ".csv"; a.click();
}

async function vAudit() {
  main.innerHTML = `<h2 class='page'>Audit Trail — SHA-256 chained, tamper-evident</h2>
  <div class="panel"><div class="row"><button class="pri" onclick="verifyAudit()">Verify chain integrity</button><span id="au_ver" class="mut"></span></div></div>
  <div class="panel"><h3>Latest entries</h3><div id="au_out">…</div></div>`;
  const rows = await api("/audit?limit=25");
  au_out.innerHTML = `<table><tr><th>#</th><th>Time</th><th>Actor</th><th>Action</th><th>Entity</th><th>IP</th></tr>
  ${rows.map(r => `<tr><td>${r.id}</td><td class="mut">${esc(r.ts.slice(0, 19))}</td><td>${esc(r.actor)}</td><td>${badge(r.action.split(".")[0])} ${esc(r.action)}</td><td>${esc(r.entity_type)}:${esc(r.entity_id)}</td><td class="mut">${esc(r.ip || "-")}</td></tr>`).join("")}</table>`;
}
async function verifyAudit() { const j = await api("/audit/verify"); au_ver.innerHTML = j.valid ? `<span class="badge b-green">CHAIN VALID — ${j.entries} entries verified</span>` : `<span class="badge b-red">TAMPER DETECTED at #${j.first_bad_id}</span>`; }

/* ---------- admin: protocol choice + user profile creation ---------- */
const PROTOCOL_MODES = ["CIMP", "ONE_RECORD", "BOTH"];
const PROTOCOL_DESC = {
  CIMP: "Classic Type B messaging — FWB / FHL / FFM / FSU over the SITA network. Legacy partners keep working unchanged.",
  ONE_RECORD: "IATA ONE Record — business events served as JSON-LD logistics objects via the REST API; SITA Type B outbox bypassed.",
  BOTH: "Dual-run during cutover — every outbound message is queued to Type B AND available through ONE Record.",
};

async function vAdmin() {
  main.innerHTML = `<h2 class='page'>Administration — Protocol &amp; Users</h2>
  <div class="panel"><h3>Outbound protocol (backend setting — operator's choice)</h3>
  <p class="mut">Open-source deployment: choose how partner messaging is carried. Change is audit-logged and takes effect immediately.</p>
  <div id="ad_proto" class="row" style="align-items:stretch">…</div>
  <p id="ad_proto_eff" class="mut"></p></div>
  <div class="panel"><h3>Create user profile (RBAC)</h3>
  <div class="grid4">
    <div class="field"><label>Username</label><input id="u_un" placeholder="ops.khi"></div>
    <div class="field"><label>Full name</label><input id="u_nm" placeholder="Ahmed Raza"></div>
    <div class="field"><label>Role</label><select id="u_role">${["ADMIN", "OPS", "FINANCE", "AGENT"].map(r => `<option>${r}</option>`).join("")}</select></div>
    <div class="field"><label>Station</label><input id="u_st" value="${esc(ME.station || "DXB")}" maxlength="3"></div>
  </div><p><button class="pri" onclick="createUser()">Create profile</button> <span class="mut">Password is generated &amp; shown once after creation.</span></p></div>
  <div class="panel"><h3>Users</h3><div id="ad_users">…</div></div>`;
  renderAdmin();
}

async function renderAdmin() {
  let p = { protocol_mode: "CIMP" };
  try { p = await api("/sita/protocol"); } catch (e) { /* non-admin: cards render read-only */ }
  ad_proto.innerHTML = PROTOCOL_MODES.map(m => `
    <button class="sec ${p.protocol_mode === m ? "on" : ""}" style="flex:1;min-height:64px;text-align:left;${p.protocol_mode === m ? "outline:2px solid currentColor" : ""}"
      onclick="setProtocol('${m}')"><b>${m === "ONE_RECORD" ? "ONE Record" : m}</b><br><span class="mut" style="font-size:11px">${PROTOCOL_DESC[m].slice(0, 90)}…</span></button>`).join("");
  ad_proto_eff.textContent = p.effect ? p.effect[p.protocol_mode] : "(read-only — ADMIN changes the protocol)";
  try {
    const users = await api("/admin/users");
    ad_users.innerHTML = `<table><tr><th>ID</th><th>Username</th><th>Role</th><th>Station</th><th>Active</th></tr>
    ${users.map(u => `<tr><td>${u.id}</td><td>${esc(u.username)}</td><td>${badge(u.role)}</td><td>${esc(u.station || "-")}</td><td>${u.active ? "✔" : "✖"}</td></tr>`).join("")}</table>`;
  } catch (e) { ad_users.innerHTML = `<p class="mut">User list needs the ADMIN role.</p>`; }
}

async function setProtocol(mode) {
  try { await api("/sita/protocol", { method: "PUT", body: JSON.stringify({ protocol_mode: mode }) });
    toast("Protocol mode → " + mode); renderAdmin();
  } catch (e) { toast("Change rejected — ADMIN only", true); }
}

async function createUser() {
  const pw = "Ac1-" + crypto.randomUUID().slice(0, 8);
  try {
    const j = await api("/admin/users", { method: "POST", body: JSON.stringify({ username: u_un.value.trim(), password: pw, role: u_role.value, station: u_st.value.toUpperCase() }) });
    prompt("One-time password for " + j.username + " — copy now (shown once):", pw);
    toast("Profile " + j.username + " (" + j.role + ") created");
    renderAdmin();
  } catch (e) { toast("Create failed — ADMIN only", true); }
}

if (TOKEN && ME) boot();
