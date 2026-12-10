/* ScamTrace MVP: Supabase publishable key is intended for browser use.
   All access is constrained by Supabase Auth and Row Level Security.
   Never place a service_role or secret key in this file. */
const SUPABASE_URL = "https://negpzbenqxcosmsmhfzx.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable__5AGM2PrnxXHKj-rUxoKqw_gQ8zQ7dm";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
let currentCase = null;
let currentDomain = null;
let cache = { evidence: [], findings: [], entities: [], scans: [] };

const $ = (id) => document.getElementById(id);
const esc = (value = "") => String(value).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const fmtDate = (value) => value ? new Date(value).toLocaleString() : "—";
const safeUrl = (value) => { try { const u = new URL(value); return ["http:","https:"].includes(u.protocol) ? u.href : null; } catch { return null; } };

function showApp(user) {
  $("login-screen").classList.add("hidden");
  $("app-shell").classList.remove("hidden");
  $("user-avatar").textContent = (user.email || "A").slice(0,1).toUpperCase();
}
function showLogin(message = "") {
  $("app-shell").classList.add("hidden");
  $("login-screen").classList.remove("hidden");
  $("login-error").textContent = message;
}
function setMessage(id, text, isError = false) {
  const node = $(id); node.textContent = text; node.style.color = isError ? "var(--red)" : "var(--accent)";
}
function activateSection(section) {
  document.querySelectorAll(".page-section").forEach(s => s.classList.add("hidden"));
  document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.section === section));
  $(section + "-section").classList.remove("hidden");
  const titles = {overview:"Case overview",evidence:"Evidence vault",findings:"Findings",entities:"Entities & relationships",scans:"Scan history"};
  $("page-title").textContent = titles[section] || "ScamTrace";
}
async function loadCase() {
  const { data: cases, error } = await db.from("scamtrace_cases").select("*").eq("case_code","GRIDBOT-001").limit(1);
  if (error) throw error;
  currentCase = cases?.[0];
  if (!currentCase) throw new Error("GRIDBOT-001 was not found in the database.");
  const { data: domains, error: domainError } = await db.from("scamtrace_domains").select("*").eq("case_id",currentCase.id).order("created_at");
  if (domainError) throw domainError;
  currentDomain = domains?.[0] || null;
  $("case-status").textContent = currentCase.case_status;
  $("risk-level").textContent = currentCase.risk_level === "unassessed" ? "Unassessed" : currentCase.risk_level[0].toUpperCase()+currentCase.risk_level.slice(1);
  $("domain-first-seen").textContent = fmtDate(currentDomain?.first_observed_at);
  await Promise.all([loadEvidence(),loadFindings(),loadEntities(),loadScans()]);
}
async function loadEvidence() {
  const { data, error } = await db.from("scamtrace_evidence").select("*").eq("case_id",currentCase.id).order("observed_at",{ascending:false});
  if (error) throw error; cache.evidence = data || [];
  $("evidence-count").textContent = cache.evidence.length; $("metric-evidence").textContent = cache.evidence.length; $("evidence-total").textContent = cache.evidence.length+" records";
  $("evidence-table").innerHTML = cache.evidence.length ? '<table class="data-table"><thead><tr><th>TITLE / SOURCE</th><th>TYPE</th><th>RELIABILITY</th><th>OBSERVED</th></tr></thead><tbody>'+cache.evidence.map(e=>'<tr><td>'+esc(e.title)+(safeUrl(e.source_url)?'<br><a target="_blank" rel="noopener noreferrer" href="'+esc(safeUrl(e.source_url))+'">Open source ↗</a>':'')+'<br><span class="muted">'+esc(e.description)+'</span></td><td>'+esc(e.evidence_type)+'</td><td>'+esc(e.reliability)+'</td><td>'+esc(fmtDate(e.observed_at))+'</td></tr>').join("")+'</tbody></table>' : '<div class="empty-state">No evidence recorded yet. Add the first source above.</div>';
  renderActivity();
}
async function loadFindings() {
  const { data, error } = await db.from("scamtrace_findings").select("*").eq("case_id",currentCase.id).order("created_at",{ascending:false});
  if (error) throw error; cache.findings = data || [];
  $("finding-count").textContent = cache.findings.length; $("metric-findings").textContent = cache.findings.length;
  $("findings-list").innerHTML = cache.findings.length ? cache.findings.map(f=>'<article class="finding-card"><div class="finding-top"><h3>'+esc(f.title)+'</h3><span class="tag neutral">'+esc(f.finding_status.replaceAll("_"," "))+'</span></div><p>'+esc(f.details || "No additional details.")+'</p><div class="meta-row"><span class="meta-pill">SEVERITY · '+esc(f.severity)+'</span><span class="meta-pill">CONFIDENCE · '+esc(f.confidence)+'</span><span class="meta-pill">'+esc(f.category.replaceAll("_"," "))+'</span><span class="meta-pill">'+esc(fmtDate(f.created_at))+'</span></div></article>').join("") : '<div class="empty-state">No findings recorded. Save a lead with its confidence level and supporting source.</div>';
  renderActivity();
}
async function loadEntities() {
  const { data, error } = await db.from("scamtrace_entities").select("*").eq("case_id",currentCase.id).order("created_at",{ascending:false});
  if (error) throw error; cache.entities = data || [];
  $("metric-entities").textContent = cache.entities.length;
  $("entities-list").innerHTML = cache.entities.length ? cache.entities.map(e=>'<article class="entity-card"><div class="finding-top"><h3>'+esc(e.display_name)+'</h3><span class="tag neutral">'+esc(e.attribution_status.replaceAll("_"," "))+'</span></div><p>'+esc(e.notes || "No notes.")+'</p><div class="meta-row"><span class="meta-pill">'+esc(e.entity_type.replaceAll("_"," "))+'</span>'+(safeUrl(e.public_reference_url)?'<a class="meta-pill" target="_blank" rel="noopener noreferrer" href="'+esc(safeUrl(e.public_reference_url))+'">PUBLIC SOURCE ↗</a>':'')+'</div></article>').join("") : '<div class="empty-state">No entity leads recorded. Add only publicly attributable records.</div>';
  renderActivity();
}
async function loadScans() {
  const { data, error } = await db.from("scamtrace_scans").select("*").eq("case_id",currentCase.id).order("started_at",{ascending:false});
  if (error) throw error; cache.scans = data || [];
  $("scans-table").innerHTML = cache.scans.length ? '<table class="data-table"><thead><tr><th>TYPE</th><th>STATUS</th><th>REQUESTED URL</th><th>STARTED</th></tr></thead><tbody>'+cache.scans.map(s=>'<tr><td>'+esc(s.scan_type)+'</td><td>'+esc(s.status)+'</td><td>'+esc(s.requested_url || "—")+'</td><td>'+esc(fmtDate(s.started_at))+'</td></tr>').join("")+'</tbody></table>' : '<div class="empty-state">No scan jobs have been run.</div>';
  renderActivity();
}
function renderActivity() {
  const rows = [
    ...cache.evidence.map(x=>({kind:"Evidence saved",title:x.title,date:x.created_at,icon:"⌕"})),
    ...cache.findings.map(x=>({kind:"Finding recorded",title:x.title,date:x.created_at,icon:"◈"})),
    ...cache.entities.map(x=>({kind:"Entity lead added",title:x.display_name,date:x.created_at,icon:"◎"}))
  ].sort((a,b)=>new Date(b.date)-new Date(a.date)).slice(0,5);
  $("activity-list").innerHTML = rows.length ? rows.map(r=>'<div class="activity-item"><div class="activity-icon">'+r.icon+'</div><div><strong>'+esc(r.title)+'</strong><small>'+esc(r.kind)+' · '+esc(fmtDate(r.date))+'</small></div></div>').join("") : '<div class="empty-state">Case created. No evidence or analysis has been added yet.</div>';
}
async function requireAdmin(user) {
  const { data, error } = await db.from("profiles").select("role,full_name").eq("id",user.id).single();
  if (error) throw error;
  if (data.role !== "admin") throw new Error("This account does not have ScamTrace administrator access.");
}
async function refresh() {
  try { await loadCase(); }
  catch (e) { console.error(e); showLogin("Unable to load the case: "+e.message); }
}

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault(); const button = event.currentTarget.querySelector("button"); button.disabled = true;
  $("login-error").textContent = "";
  const { data, error } = await db.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});
  button.disabled = false;
  if (error) return showLogin(error.message);
  try { await requireAdmin(data.user); showApp(data.user); await refresh(); }
  catch (e) { await db.auth.signOut(); showLogin(e.message); }
});
$("signout-btn").addEventListener("click", async () => { await db.auth.signOut(); showLogin(); });
document.querySelectorAll(".nav-item").forEach(button=>button.addEventListener("click",()=>activateSection(button.dataset.section)));
document.querySelectorAll("[data-go]").forEach(button=>button.addEventListener("click",()=>activateSection(button.dataset.go)));

$("evidence-form").addEventListener("submit", async (event) => {
  event.preventDefault(); const form=event.currentTarget; const f=new FormData(form);
  const source = String(f.get("source_url")||"").trim();
  if (source && !safeUrl(source)) return setMessage("evidence-message","Use a valid http or https source URL.",true);
  const { data:userData } = await db.auth.getUser();
  const observed = f.get("observed_at") ? new Date(f.get("observed_at")).toISOString() : new Date().toISOString();
  const { error } = await db.from("scamtrace_evidence").insert({case_id:currentCase.id,domain_id:currentDomain?.id||null,evidence_type:f.get("evidence_type"),title:String(f.get("title")).trim(),description:String(f.get("description")||"").trim(),source_url:source||null,reliability:f.get("reliability"),observed_at:observed,captured_by:userData.user.id});
  if (error) return setMessage("evidence-message",error.message,true);
  form.reset(); setMessage("evidence-message","Evidence saved."); await loadEvidence();
});
$("finding-form").addEventListener("submit", async (event) => {
  event.preventDefault(); const form=event.currentTarget; const f=new FormData(form);
  const { data:userData } = await db.auth.getUser();
  const { error } = await db.from("scamtrace_findings").insert({case_id:currentCase.id,domain_id:currentDomain?.id||null,title:String(f.get("title")).trim(),details:String(f.get("details")||"").trim(),category:f.get("category"),severity:f.get("severity"),confidence:f.get("confidence"),created_by:userData.user.id});
  if (error) return setMessage("finding-message",error.message,true);
  form.reset(); setMessage("finding-message","Finding saved for review."); await loadFindings();
});
$("entity-form").addEventListener("submit", async (event) => {
  event.preventDefault(); const form=event.currentTarget; const f=new FormData(form);
  const source=String(f.get("public_reference_url")||"").trim();
  if (source && !safeUrl(source)) return setMessage("entity-message","Use a valid http or https public reference URL.",true);
  const { error } = await db.from("scamtrace_entities").insert({case_id:currentCase.id,entity_type:f.get("entity_type"),display_name:String(f.get("display_name")).trim(),public_reference_url:source||null,attribution_status:f.get("attribution_status"),notes:String(f.get("notes")||"").trim()});
  if (error) return setMessage("entity-message",error.message,true);
  form.reset(); setMessage("entity-message","Entity lead saved."); await loadEntities();
});

(async function init(){
  const { data } = await db.auth.getSession();
  if (!data.session) return showLogin();
  try { await requireAdmin(data.session.user); showApp(data.session.user); await refresh(); }
  catch (e) { await db.auth.signOut(); showLogin(e.message); }
})();
