import {
  state, html, $, $$, GET, POST, PATCH, PUT, can, route, navigate, formModal, toast, fail, pill, setQuery, inr, fdate, fdt, fts, label,
  todayStr, STAGE_LABEL, diff,
} from './core.js';
import { refreshBadges } from './main.js';

function kpi(lab, value, sub, href, alert) {
  const inner = html`<div class="label">${lab}</div><div class="value">${value}</div>${sub ? html`<div class="sub">${sub}</div>` : ''}`;
  return href ? html`<a href="${href}" class="kpi ${alert ? 'alert' : ''}">${inner}</a>` : html`<div class="kpi ${alert ? 'alert' : ''}">${inner}</div>`;
}

function bars(rows, order, labels) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return html`<div>${order.map((k) => {
    const n = rows.find((r) => r.stage === k)?.n || 0;
    return html`<div style="display:grid;grid-template-columns:130px 1fr 40px;gap:8px;align-items:center;margin-bottom:6px">
      <span class="small">${labels[k] || label(k)}</span>
      <div style="background:var(--col-bg);border-radius:4px;height:14px"><div style="width:${Math.round((n / max) * 100)}%;background:var(--blue);height:100%;border-radius:4px"></div></div>
      <span class="small right"><b>${n}</b></span></div>`;
  })}</div>`;
}

// ---------------- Dashboard ----------------
async function dashboard(view) {
  const d = await GET('/dashboard');
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const tiles = [];
  if (d.myTasksDue) tiles.push(kpi('Follow-ups due', d.myTasksDue, 'today or overdue', '#/my-day', true));
  if (d.mine) {
    tiles.push(kpi('My active candidates', d.mine.active, 'in open pipelines', '#/my-day'));
    tiles.push(kpi('My submissions', d.mine.submissions, 'this month'));
    tiles.push(kpi('My joinings', d.mine.joins, 'this month', '#/placements'));
  }
  if (d.openJobs) tiles.push(kpi('Open job orders', d.openJobs.n, `${d.openJobs.positions} positions`, '#/jobs'));
  if (d.interviewsToday != null) tiles.push(kpi('Interviews today', d.interviewsToday, `${d.interviewsTomorrow} tomorrow`, '#/interviews'));
  if (d.joinsThisMonth != null && !d.mine) tiles.push(kpi('Joinings this month', d.joinsThisMonth, `${d.offersPending} offers pending`, '#/placements'));
  if (d.candidates) tiles.push(kpi('Candidates', d.candidates.total, `+${d.candidates.this_month || 0} this month`, '#/candidates'));
  if (d.deals) {
    const open = d.deals.filter((x) => !['won', 'lost'].includes(x.stage));
    tiles.push(kpi('Open sales pipeline', inr(open.reduce((a, x) => a + x.value, 0)), `${open.reduce((a, x) => a + x.n, 0)} deals`, '#/deals'));
    tiles.push(kpi('Deals won this month', d.wonThisMonth.n, inr(d.wonThisMonth.value)));
  }
  if (d.revenue) {
    tiles.push(kpi('Invoiced this month', inr(d.revenue.invoiced_month), 'before GST', '#/invoices'));
    tiles.push(kpi('Collected this month', inr(d.revenue.collected_month), null, '#/invoices?status=paid'));
    tiles.push(kpi('Outstanding', inr(d.revenue.outstanding), d.revenue.overdue ? `${inr(d.revenue.overdue)} overdue` : 'none overdue', '#/invoices?status=sent', d.revenue.overdue > 0));
    if (d.uninvoiced.n) tiles.push(kpi('Joined, not invoiced', d.uninvoiced.n, inr(d.uninvoiced.value) + ' in fees', '#/placements?status=joined', true));
  }
  view.innerHTML = String(html`
    <div class="page-head"><h1>${greet}, ${state.user.name.split(' ')[0]}</h1><span class="muted">${fdate(d.today)}</span></div>
    <div class="kpis">${tiles}</div>
    <div class="grid g2">
      ${d.pipeline ? html`<div class="card"><h2>Candidate pipeline (open jobs)</h2>${bars(d.pipeline, ['sourced', 'screened', 'submitted', 'interview', 'selected', 'offered'], STAGE_LABEL)}</div>` : ''}
      ${d.deals ? html`<div class="card"><h2>Sales pipeline</h2>${bars(d.deals, state.meta.dealStages, STAGE_LABEL)}</div>` : ''}
      ${d.urgentJobs?.length ? html`<div class="card"><h2>Urgent job orders</h2><table><tbody>${d.urgentJobs.map((j) => html`<tr class="click" data-href="#/jobs/${j.id}">
        <td><b>${j.title}</b><div class="small muted">${j.client_name}</div></td><td class="num">${j.submitted}/${j.openings}<div class="small muted">submitted/openings</div></td></tr>`)}</tbody></table></div>` : ''}
      ${d.guaranteeRisk?.length ? html`<div class="card"><h2>Placements in guarantee period</h2><p class="small muted">Check in with these candidates – a drop-out means a free replacement.</p>
        <table><tbody>${d.guaranteeRisk.map((p) => html`<tr><td>${p.candidate_name}<div class="small muted">${p.client_name}</div></td><td>joined ${fdate(p.joining_date)}</td><td class="amber">till ${fdate(p.guarantee_until)}</td></tr>`)}</tbody></table></div>` : ''}
    </div>`);
  $$('[data-href]', view).forEach((tr) => { tr.onclick = () => navigate(tr.dataset.href); });
}

// ---------------- My Day ----------------
async function myDay(view) {
  const t = todayStr();
  const [tasks, calls, interviews, apps] = await Promise.all([
    GET('/tasks'),
    GET('/calls'),
    can('pipeline') ? GET(`/interviews?from=${t}&to=${todayStr(1)}&mine=1`) : [],
    can('pipeline') && state.user.role !== 'sales' ? GET('/applications?mine=1&open=1') : [],
  ]);
  const myLog = calls.rows[0] || {};
  const entityHref = (a) => ({ deal: `#/deals/${a.entity_id}`, client: `#/clients/${a.entity_id}`, candidate: `#/candidates/${a.entity_id}`, job: `#/jobs/${a.entity_id}` }[a.entity_type] || '#');
  const groups = [['Overdue', tasks.filter((x) => x.due_at.slice(0, 10) < t), 'red'], ['Today', tasks.filter((x) => x.due_at.slice(0, 10) === t), 'amber'], ['Upcoming', tasks.filter((x) => x.due_at.slice(0, 10) > t), '']];
  view.innerHTML = String(html`
    <div class="page-head"><h1>My Day</h1><span class="muted">${fdate(t)}</span></div>
    <div class="grid g-side"><div>
      <div class="card"><h2>Follow-ups</h2>${tasks.length ? groups.filter((g) => g[1].length).map(([name, items, cls]) => html`<h3 class="${cls}">${name} (${items.length})</h3>
        <ul class="timeline">${items.map((a) => html`<li><label class="check" style="align-items:flex-start"><input type="checkbox" data-done="${a.id}" style="margin-top:3px">
          <div><div>${a.body}</div><div class="meta">${fdt(a.due_at)} · <a href="${entityHref(a)}">${a.entity_label || label(a.entity_type)}</a> · ${label(a.kind)}</div></div></label></li>`)}</ul>`)
        : html`<p class="muted">Nothing pending. Add follow-ups from any deal, client, or candidate page.</p>`}</div>
      ${apps.length ? html`<div class="card"><h2>My active candidates</h2><div class="table-wrap"><table><thead><tr><th>Candidate</th><th>Job</th><th>Stage</th><th>Last update</th></tr></thead>
        <tbody>${apps.map((a) => html`<tr class="click" data-href="#/jobs/${a.job_id}"><td>${a.candidate_name}<div class="small muted">${a.phone}</div></td><td>${a.job_title}<div class="small muted">${a.client_name}</div></td>
          <td>${pill(a.stage)}</td><td class="small">${fts(a.updated_at)}</td></tr>`)}</tbody></table></div></div>` : ''}
    </div><div>
      ${can('calls', 'write') ? html`<div class="card"><h2>📞 Today's calling</h2><form id="calls" class="form-grid">
        <label class="f"><span>Calls made</span><input type="number" min="0" name="calls_made" value="${myLog.calls_made ?? ''}"></label>
        <label class="f"><span>Connected</span><input type="number" min="0" name="connected" value="${myLog.connected ?? ''}"></label>
        <label class="f"><span>Interested</span><input type="number" min="0" name="interested" value="${myLog.interested ?? ''}"></label>
        <label class="f full"><span>Notes</span><textarea name="notes" rows="2">${myLog.notes ?? ''}</textarea></label>
        <div class="full"><button class="btn primary">Save</button></div></form>
        <p class="small muted">Today so far: ${myLog.candidates_added ?? 0} candidates added · ${myLog.submissions ?? 0} submissions · ${myLog.interviews_scheduled ?? 0} interviews scheduled</p></div>` : ''}
      ${interviews.length ? html`<div class="card"><h2>📅 My interviews</h2>${interviews.map((i) => html`<div style="margin-bottom:8px"><b>${fdt(i.scheduled_at)}</b><div>${i.candidate_name} – ${i.job_title}</div><div class="small muted">${i.client_name} · ${pill(i.status)}</div></div>`)}</div>` : ''}
    </div></div>`);
  $$('[data-href]', view).forEach((tr) => { tr.onclick = () => navigate(tr.dataset.href); });
  $$('[data-done]', view).forEach((cb) => { cb.onchange = async () => { await PATCH(`/activities/${cb.dataset.done}`, { done: true }).catch(fail); refreshBadges(); myDay(view); }; });
  const f = $('#calls', view);
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const num = (n) => Number(f.elements[n].value || 0);
    try { await PUT('/calls', { calls_made: num('calls_made'), connected: num('connected'), interested: num('interested'), notes: f.elements.notes.value || null }); toast('Calling log saved'); } catch (ex) { fail(ex); }
  };
}

// ---------------- Reports ----------------
async function reportsPage(view, _p, query) {
  const from = query.from || todayStr().slice(0, 8) + '01';
  const to = query.to || todayStr();
  const tab = query.tab || 'recruiters';
  const qs = `from=${from}&to=${to}`;
  view.innerHTML = String(html`
    <div class="page-head"><h1>Reports</h1></div>
    <form class="filters" id="rf"><label class="check">From <input type="date" name="from" value="${from}"></label><label class="check">To <input type="date" name="to" value="${to}"></label><button class="btn">Apply</button></form>
    <div class="tabs">${[['recruiters', 'Recruiter scorecard'], ['funnel', 'Funnel & sources'], ['sales', 'Sales & clients']].map(([k, l]) => html`<button data-tab="${k}" class="${tab === k ? 'active' : ''}">${l}</button>`)}</div>
    <div id="rep" class="muted">Loading…</div>`);
  const go = (nq) => { setQuery(nq); reportsPage(view, _p, nq); };
  const f = $('#rf', view);
  f.onsubmit = (e) => { e.preventDefault(); go({ ...query, from: f.elements.from.value, to: f.elements.to.value }); };
  $$('[data-tab]', view).forEach((b) => { b.onclick = () => go({ ...query, from, to, tab: b.dataset.tab }); });
  const out = $('#rep', view);
  if (tab === 'recruiters') {
    const r = await GET(`/reports/recruiters?${qs}`);
    const tot = (k) => r.rows.reduce((a, x) => a + x[k], 0);
    const cols = [['calls', 'Calls'], ['connected', 'Connected'], ['sourced', 'Candidates added'], ['submissions', 'Submissions'], ['interviews', 'Interviews'], ['selections', 'Selections'], ['joins', 'Joinings']];
    out.innerHTML = String(html`<div class="card table-wrap"><table><thead><tr><th>Recruiter</th>${cols.map(([, l]) => html`<th class="num">${l}</th>`)}<th class="num">Fee revenue</th><th class="num">Submit → join</th></tr></thead>
      <tbody>${r.rows.map((x) => html`<tr><td><b>${x.name}</b></td>${cols.map(([k]) => html`<td class="num">${x[k]}</td>`)}<td class="num">${inr(x.revenue)}</td>
        <td class="num">${x.submissions ? Math.round((x.joins / x.submissions) * 100) + '%' : '—'}</td></tr>`)}
        <tr><td><b>Total</b></td>${cols.map(([k]) => html`<td class="num"><b>${tot(k)}</b></td>`)}<td class="num"><b>${inr(tot('revenue'))}</b></td><td></td></tr></tbody></table></div>`);
  } else if (tab === 'funnel') {
    const r = await GET(`/reports/funnel?${qs}`);
    out.innerHTML = String(html`<div class="grid g2"><div class="card"><h2>Pipeline movement</h2><p class="small muted">Candidates who reached each stage in this period.</p>
      ${bars(r.rows, state.meta.appStages, STAGE_LABEL)}<p>Average time to fill: <b>${r.timeToFill != null ? r.timeToFill + ' days' : '—'}</b></p></div>
      <div class="card"><h2>Candidate sources</h2><table><thead><tr><th>Source</th><th class="num">Candidates</th><th class="num">Placed</th><th class="num">Rate</th></tr></thead>
      <tbody>${r.sources.length ? r.sources.map((s) => html`<tr><td>${s.source}</td><td class="num">${s.candidates}</td><td class="num">${s.placed}</td><td class="num">${s.candidates ? Math.round((s.placed / s.candidates) * 100) + '%' : '—'}</td></tr>`)
        : html`<tr><td colspan="4" class="empty">No new candidates in this period.</td></tr>`}</tbody></table></div></div>`);
  } else {
    const r = await GET(`/reports/sales?${qs}`);
    out.innerHTML = String(html`<div class="card table-wrap"><h2>Sales team</h2><table><thead><tr><th>Person</th><th class="num">New deals</th><th class="num">Won</th><th class="num">Won value</th><th class="num">Lost</th><th class="num">Win rate</th><th class="num">Open pipeline</th></tr></thead>
      <tbody>${r.people.map((p) => html`<tr><td><b>${p.name}</b></td><td class="num">${p.new_deals}</td><td class="num">${p.won}</td><td class="num">${inr(p.won_value)}</td><td class="num">${p.lost}</td>
        <td class="num">${p.won + p.lost ? Math.round((p.won / (p.won + p.lost)) * 100) + '%' : '—'}</td><td class="num">${inr(p.open_pipeline)}</td></tr>`)}</tbody></table></div>
      <div class="grid g2" style="margin-top:16px"><div class="card table-wrap"><h2>Top clients</h2><table><thead><tr><th>Client</th><th class="num">Joinings</th><th class="num">Invoiced</th><th class="num">Outstanding</th></tr></thead>
        <tbody>${r.clients.filter((c) => c.joins || c.invoiced || c.outstanding).map((c) => html`<tr class="click" data-href="#/clients/${c.id}"><td>${c.name}</td><td class="num">${c.joins}</td><td class="num">${inr(c.invoiced)}</td><td class="num">${inr(c.outstanding)}</td></tr>`)}</tbody></table></div>
      <div class="card"><h2>Why deals were lost</h2>${r.lostReasons.length ? html`<table><tbody>${r.lostReasons.map((l) => html`<tr><td>${l.reason}</td><td class="num">${l.n}</td></tr>`)}</tbody></table>` : html`<p class="muted">No lost deals in this period.</p>`}</div></div>`);
    $$('[data-href]', out).forEach((tr) => { tr.onclick = () => navigate(tr.dataset.href); });
  }
}

// ---------------- Team daily report ----------------
async function teamPage(view, _p, query) {
  const date = query.date || todayStr();
  const r = await GET(`/calls?date=${date}`);
  const tot = (k) => r.rows.reduce((a, x) => a + (x[k] || 0), 0);
  const cols = [['calls_made', 'Calls'], ['connected', 'Connected'], ['interested', 'Interested'], ['candidates_added', 'Candidates added'], ['submissions', 'Submissions'], ['interviews_scheduled', 'Interviews scheduled']];
  view.innerHTML = String(html`
    <div class="page-head"><h1>Team Daily Report</h1><div class="spacer"></div><input type="date" name="date" value="${date}" style="width:auto"><button class="btn" data-print>🖨 Print</button></div>
    <div class="card table-wrap"><table><thead><tr><th>Recruiter</th>${cols.map(([, l]) => html`<th class="num">${l}</th>`)}<th>Notes</th></tr></thead>
      <tbody>${r.rows.map((x) => html`<tr><td><b>${x.name}</b></td>${cols.map(([k]) => html`<td class="num ${k === 'calls_made' && x.calls_made == null ? 'red' : ''}">${x[k] ?? (k === 'calls_made' ? 'not logged' : 0)}</td>`)}<td class="small">${x.notes || ''}</td></tr>`)}
      <tr><td><b>Total</b></td>${cols.map(([k]) => html`<td class="num"><b>${tot(k)}</b></td>`)}<td></td></tr></tbody></table></div>`);
  $('[name=date]', view).onchange = (e) => { const nq = { date: e.target.value }; setQuery(nq); teamPage(view, _p, nq); };
  $('[data-print]', view).onclick = () => window.print();
}

// ---------------- Users ----------------
async function usersPage(view) {
  const users = await GET('/users');
  const fields = (isNew) => [
    { name: 'name', label: 'Full name', required: true },
    { name: 'email', label: 'Email (login)', type: 'email', required: true },
    { name: 'phone', label: 'Phone', type: 'tel' },
    { name: 'title', label: 'Job title', placeholder: 'e.g. Senior Dental Recruiter' },
    { name: 'role', label: 'Role', type: 'select', required: true, options: [['recruiter', 'Recruiter'], ['sales', 'Sales / BD'], ['finance', 'Finance'], ['admin', 'Admin (full access)']] },
    { name: 'password', label: isNew ? 'Initial password' : 'Reset password (leave blank to keep)', type: 'password', required: isNew },
    ...(isNew ? [] : [{ name: 'active', label: 'Active (can sign in)', type: 'checkbox' }]),
  ];
  view.innerHTML = String(html`
    <div class="page-head"><h1>Users</h1><div class="spacer"></div><button class="btn primary" data-new>+ Add user</button></div>
    <div class="card"><p class="small muted" style="margin-top:0"><b>Recruiter</b>: candidates, jobs, pipeline, interviews, call logs. <b>Sales</b>: leads, deals, clients, job orders. <b>Finance</b>: invoices and payments. <b>Admin</b>: everything, including users and settings.</p>
    <div class="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Role</th><th>Status</th><th></th></tr></thead>
    <tbody>${users.map((u) => html`<tr><td><b>${u.name}</b><div class="small muted">${u.title || ''}</div></td><td>${u.email}</td><td>${u.phone || '—'}</td><td style="text-transform:capitalize">${u.role}</td>
      <td>${u.active ? pill('active') : pill('inactive')}</td><td class="right"><button class="btn sm" data-edit="${u.id}">Edit</button></td></tr>`)}</tbody></table></div></div>`);
  const reload = async () => { state.users = await GET('/users'); usersPage(view); };
  $('[data-new]', view).onclick = async () => {
    if (await formModal({ title: 'Add user', fields: fields(true), values: { role: 'recruiter' }, intro: 'Share the initial password privately; they can change it under “My account”.',
      onSubmit: (d) => POST('/users', d) })) { toast('User added'); reload(); }
  };
  $$('[data-edit]', view).forEach((b) => { b.onclick = async () => {
    const u = users.find((x) => String(x.id) === b.dataset.edit);
    if (await formModal({ title: `Edit ${u.name}`, fields: fields(false), values: { ...u, active: Boolean(u.active) },
      onSubmit: (d) => { const ch = diff({ ...u, active: Boolean(u.active) }, d); if (!d.password) delete ch.password; return PATCH(`/users/${u.id}`, ch); } })) { toast('User updated'); reload(); }
  }; });
}

// ---------------- Settings ----------------
async function settingsPage(view) {
  const s = await GET('/settings');
  const fields = [
    { name: 'company_name', label: 'Company name', required: true, full: true },
    { name: 'company_address', label: 'Address (printed on invoices)', type: 'textarea', full: true, rows: 2 },
    { name: 'company_state', label: 'State (for GST)', type: 'select', options: state.meta.states, required: true },
    { name: 'company_gstin', label: 'GSTIN' },
    { name: 'company_phone', label: 'Phone' },
    { name: 'company_email', label: 'Email', type: 'email' },
    { name: 'invoice_prefix', label: 'GST invoice number prefix', required: true },
    { name: 'regular_invoice_prefix', label: 'Regular (non-GST) invoice number prefix', required: true },
    { name: 'gst_rate', label: 'GST rate (%)', type: 'number', step: '0.01', required: true },
    { name: 'default_fee_percent', label: 'Default placement fee (% of annual CTC)', type: 'number', step: '0.01' },
    { name: 'bank_details', label: 'Bank details (printed on invoices)', type: 'textarea', full: true, rows: 3 },
    { name: 'login_alert_emails', label: 'Send sign-in alerts to (emails, comma-separated)', full: true },
  ];
  view.innerHTML = String(html`<div class="page-head"><h1>Settings</h1></div><div class="card"><button class="btn primary" data-edit>Edit settings</button>
    <dl class="facts" style="margin-top:16px">${fields.map((f) => html`<dt>${f.label}</dt><dd style="white-space:pre-wrap">${s[f.name] || '—'}</dd>`)}</dl></div>
    <div class="card"><h2>Email alerts</h2>
      ${s.email_ready
        ? html`<p><span class="pill green">Email is set up</span></p>
          <p>An email goes to <b>${s.login_alert_emails || '(no one yet – add addresses with Edit settings)'}</b> every time someone signs in,
          and when an account is locked after 5 wrong passwords.</p>
          <button class="btn" data-test-mail>Send test email</button>`
        : html`<p><span class="pill amber">Not set up</span></p>
          <p>To get an email whenever someone signs in, add a <code>RESEND_API_KEY</code> in the app's hosting settings
          (Cloudflare: Settings → Variables), redeploy, and then enter the addresses above. The README explains the steps.</p>`}</div>
    <div class="card"><h2>Website integration</h2><p>The public website can send applications, staffing requests, job listings and the application tracker straight into this system.
      Set <code>CRM_API_BASE</code> at the top of the website's <code>app.js</code> to this server's address (for example <code>https://app.oxivhr.com</code>).</p></div>`);
  const testBtn = $('[data-test-mail]', view);
  if (testBtn) {
    testBtn.onclick = async () => {
      testBtn.disabled = true;
      try {
        const r = await POST('/settings/test-email');
        toast(`Test email sent to ${r.to.join(', ')}`);
      } catch (e) { toast(e.message, 'error'); } finally { testBtn.disabled = false; }
    };
  }
  $('[data-edit]', view).onclick = async () => {
    if (await formModal({ title: 'Edit settings', fields, values: s, wide: true, onSubmit: (d) => PUT('/settings', d) })) {
      state.settings = await GET('/settings');
      toast('Settings saved');
      settingsPage(view);
    }
  };
}

async function auditPage(view) {
  const rows = await GET('/audit');
  view.innerHTML = String(html`<div class="page-head"><h1>Audit Log</h1><span class="muted">last 300 events</span></div>
    <div class="card table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Details</th></tr></thead>
    <tbody>${rows.map((r) => html`<tr><td class="nowrap small">${fts(r.created_at)}</td><td>${r.user_name || (r.action === 'website_submission' ? 'Website' : '—')}</td><td>${label(r.action)}</td>
      <td>${r.entity ? `${r.entity} #${r.entity_id ?? ''}` : ''}</td><td class="small muted" style="max-width:420px;word-break:break-word">${r.details || ''}</td></tr>`)}</tbody></table></div>`);
}

export default function registerAdmin() {
  route('/', dashboard);
  route('/my-day', myDay);
  route('/reports', reportsPage);
  route('/team', teamPage);
  route('/users', usersPage);
  route('/settings', settingsPage);
  route('/audit', auditPage);
}
