import {
  state, html, raw, $, $$, api, GET, POST, PATCH, DEL, can, route, navigate, openModal, formModal, toast, fail, diff, timeline,
  pill, setQuery, inr, lakh, fdate, fdt, fts, label, todayStr, STAGE_LABEL,
} from './core.js';
import { chooseInvoiceType } from './finance.js';

const recruiters = () => state.users.filter((u) => u.active && ['recruiter', 'admin'].includes(u.role)).map((u) => [u.id, u.name]);
const CATEGORY_LABEL = { dental: 'Dental', doctors: 'Doctors / RMO', surgical: 'Surgical', critical_care: 'Critical care', nursing: 'Nursing',
  technicians: 'Diagnostics & paramedical', admin: 'Hospital admin' };
const BOARD_STAGES = ['sourced', 'screened', 'submitted', 'interview', 'selected', 'offered', 'joined'];

// ---------------- Job orders ----------------
export async function jobForm(values = {}, existing = null) {
  const clients = await GET('/clients');
  const fields = [
    { name: 'title', label: 'Job title', required: true, full: true, placeholder: 'e.g. ICU Staff Nurse, MDS Endodontist, RMO (Night)' },
    { name: 'client_id', label: 'Client', type: 'select', required: true, options: clients.map((c) => [c.id, c.name]), numeric: true },
    { name: 'category', label: 'Category', type: 'select', options: state.meta.jobCategories.map((c) => [c, CATEGORY_LABEL[c] || c]) },
    { name: 'specialty', label: 'Specialty' },
    { name: 'qualification', label: 'Qualification required', placeholder: 'e.g. B.Sc Nursing / GNM with TSNC registration' },
    { name: 'experience_min', label: 'Experience from (years)', type: 'number', min: 0, step: '0.5' },
    { name: 'experience_max', label: 'Experience to (years)', type: 'number', min: 0, step: '0.5' },
    { name: 'salary_min', label: 'Salary from (₹/month)', type: 'number', min: 0 },
    { name: 'salary_max', label: 'Salary to (₹/month)', type: 'number', min: 0 },
    { name: 'location', label: 'Location' },
    { name: 'shift', label: 'Shift / timing' },
    { name: 'openings', label: 'Openings', type: 'number', min: 1, required: true },
    { name: 'engagement_model', label: 'Engagement', type: 'select', required: true, options: [['permanent', 'Permanent recruitment'], ['contract', 'Payroll / contract staffing']] },
    { name: 'status', label: 'Status', type: 'select', required: true, options: state.meta.jobStatuses.map((s) => [s, label(s)]) },
    { name: 'assignee_ids', label: 'Assigned recruiters', type: 'checks', options: recruiters(), full: true },
    { name: 'urgent', label: 'Urgent requirement', type: 'checkbox' },
    { name: 'is_public', label: 'Show on oxivhr.com job board', type: 'checkbox' },
    { name: 'description', label: 'Description / notes', type: 'textarea', full: true },
  ];
  return formModal({
    title: existing ? 'Edit job order' : 'New job order', wide: true, fields,
    values: existing ? { ...existing, assignee_ids: existing.assignees.map((a) => a.id) }
      : { openings: 1, engagement_model: 'permanent', status: 'open', is_public: true, assignee_ids: state.user.role === 'recruiter' ? [state.user.id] : [], ...values },
    onSubmit: async (d) => {
      if (values.deal_id) d.deal_id = values.deal_id;
      if (existing) return PATCH(`/jobs/${existing.id}`, { ...diff(existing, d), assignee_ids: d.assignee_ids });
      const r = await POST('/jobs', d);
      toast('Job order created');
      return r;
    },
  });
}

const expRange = (j) => (j.experience_min != null || j.experience_max != null ? `${j.experience_min ?? 0}–${j.experience_max ?? '+'} yrs` : '');
const salRange = (j) => (j.salary_min || j.salary_max ? `${inr(j.salary_min)}–${inr(j.salary_max)}/mo` : '');

async function jobsPage(view, _p, query) {
  const q = { status: 'open', ...query };
  const params = new URLSearchParams({ ...(q.status !== 'all' && { status: q.status }), ...(q.q && { q: q.q }), ...(q.mine && { mine: '1' }) });
  const jobs = await GET(`/jobs?${params}`);
  view.innerHTML = String(html`
    <div class="page-head"><h1>Job Orders</h1><span class="muted">${jobs.length}</span><div class="spacer"></div>
      ${can('jobs', 'write') ? html`<button class="btn primary" data-new>+ New job order</button>` : ''}</div>
    <div class="filters"><input type="search" name="q" placeholder="Search title, specialty, location, client…" value="${q.q || ''}">
      <select name="status">${[['open', 'Open'], ['on_hold', 'On hold'], ['filled', 'Filled'], ['cancelled', 'Cancelled'], ['all', 'All']].map(([v, l]) => html`<option value="${v}" ${q.status === v ? raw('selected') : ''}>${l}</option>`)}</select>
      <label class="check"><input type="checkbox" name="mine" ${q.mine ? raw('checked') : ''}> Assigned to me</label></div>
    <div class="card table-wrap"><table><thead><tr><th>Job</th><th>Client</th><th>Status</th><th class="num">Openings</th><th class="num">In pipeline</th><th class="num">Submitted</th><th class="num">Joined</th><th>Recruiters</th><th>Age</th></tr></thead>
    <tbody>${jobs.length ? jobs.map((j) => {
      const age = Math.floor((Date.now() - new Date(j.created_at.replace(' ', 'T') + 'Z')) / 864e5);
      return html`<tr class="click" data-id="${j.id}"><td><b>${j.title}</b> ${j.urgent ? pill('urgent', 'Urgent') : ''} ${pill(j.engagement_model)}
        <div class="small muted">${[j.location, expRange(j), salRange(j)].filter(Boolean).join(' · ')}</div></td>
        <td>${j.client_name}</td><td>${pill(j.status)}</td><td class="num">${j.openings}</td><td class="num">${j.applicants}</td><td class="num">${j.submitted}</td><td class="num">${j.joined}</td>
        <td>${j.assignees || html`<span class="red">Unassigned</span>`}</td><td class="${age > 30 && j.status === 'open' ? 'red' : ''}">${age}d</td></tr>`;
    }) : html`<tr><td colspan="9" class="empty">No job orders.</td></tr>`}</tbody></table></div>`);
  $$('tr.click', view).forEach((tr) => { tr.onclick = () => navigate(`#/jobs/${tr.dataset.id}`); });
  const go = (nq) => { setQuery(nq); jobsPage(view, _p, nq); };
  let t;
  $('[name=q]', view).oninput = (e) => { clearTimeout(t); t = setTimeout(() => go({ ...q, q: e.target.value }), 350); };
  $('[name=status]', view).onchange = (e) => go({ ...q, status: e.target.value });
  $('[name=mine]', view).onchange = (e) => go({ ...q, mine: e.target.checked ? '1' : '' });
  $('[data-new]', view)?.addEventListener('click', async () => { const r = await jobForm(); if (r) navigate(`#/jobs/${r.id}`); });
}

/** Move an application to a new stage, collecting any details the stage needs. Returns true if changed. */
export async function changeStage(app, stage, ctx = {}) {
  const fields = [];
  if (stage === 'offered' || stage === 'joined') {
    fields.push({ name: 'annual_ctc', label: 'Annual CTC offered (₹)', type: 'number', min: 1, required: !app.placement });
    if (stage === 'joined') fields.push({ name: 'joining_date', label: 'Joining date', type: 'date', required: true });
    else fields.push({ name: 'joining_date', label: 'Expected joining date', type: 'date' });
    fields.push({ name: 'fee_amount', label: 'Override fee (₹) – leave blank to use client agreement', type: 'number', min: 0, full: true });
  }
  if (stage === 'rejected' || stage === 'dropped') {
    fields.push({ name: 'rejection_reason', label: 'Reason', required: true, full: true,
      placeholder: stage === 'rejected' ? 'e.g. Not enough ICU experience, salary mismatch' : 'e.g. Candidate not responding, accepted other offer' });
  }
  fields.push({ name: 'note', label: 'Note (optional)', type: 'textarea', full: true, rows: 2 });
  const needsForm = stage !== 'screened' && stage !== 'sourced';
  const send = (d) => PATCH(`/applications/${app.id}`, { stage, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v != null)) });
  if (!needsForm) {
    try { await send({}); return true; } catch (e) { fail(e); return false; }
  }
  const r = await formModal({
    title: `${ctx.name || app.candidate_name} → ${STAGE_LABEL[stage]}`, fields,
    values: { annual_ctc: app.placement?.annual_ctc, joining_date: app.placement?.joining_date },
    intro: stage === 'submitted' ? 'Mark this profile as shared with the client.' : stage === 'joined' ? 'The placement fee is calculated from the client agreement and the guarantee period starts on the joining date.' : '',
    onSubmit: send,
  });
  if (r && stage === 'joined') toast('🎉 Joined! Finance can now raise the invoice.');
  return Boolean(r);
}

export async function scheduleInterview(app, onDone) {
  const r = await formModal({
    title: `Schedule interview – ${app.candidate_name}`,
    fields: [
      { name: 'scheduled_at', label: 'Date & time', type: 'datetime-local', required: true },
      { name: 'round', label: 'Round', placeholder: 'e.g. HR round, Medical Director' },
      { name: 'mode', label: 'Mode', type: 'select', required: true, options: [['in_person', 'In person'], ['video', 'Video call'], ['phone', 'Phone']] },
      { name: 'location', label: 'Venue / link', full: true },
    ],
    values: { scheduled_at: todayStr(1) + 'T10:30', mode: 'in_person' },
    onSubmit: (d) => POST('/interviews', { ...d, application_id: app.id }),
  });
  if (r) { toast('Interview scheduled'); onDone?.(); }
}

async function openApplication(appId, onChange) {
  const a = await GET(`/applications/${appId}`);
  const w = can('pipeline', 'write');
  const m = openModal({
    title: `${a.candidate_name} – ${a.job_title}`, wide: true,
    body: html`<div class="grid g2"><div>
        <p>${pill(a.stage)} at <b>${a.client_name}</b></p>
        <dl class="facts"><dt>Phone</dt><dd><a href="tel:${a.phone}">${a.phone}</a> · <a href="https://wa.me/91${a.phone}" target="_blank" rel="noopener">WhatsApp</a></dd>
          <dt>Email</dt><dd>${a.email || '—'}</dd><dt>Profile</dt><dd><a href="#/candidates/${a.candidate_id}" data-close>Open candidate</a></dd>
          ${a.rejection_reason ? html`<dt>Reason</dt><dd>${a.rejection_reason}</dd>` : ''}</dl>
        ${a.placement ? html`<h3 style="margin-top:16px">Offer / placement</h3><dl class="facts">
          <dt>Annual CTC</dt><dd>${inr(a.placement.annual_ctc)}</dd><dt>Fee</dt><dd>${inr(a.placement.fee_amount)}</dd>
          <dt>Joining</dt><dd>${fdate(a.placement.joining_date)}</dd><dt>Guarantee till</dt><dd>${fdate(a.placement.guarantee_until)}</dd>
          <dt>Status</dt><dd>${pill(a.placement.status === 'offered' ? 'offered' : a.placement.status)}</dd></dl>` : ''}
        ${w ? html`<h3 style="margin-top:16px">Move to</h3><div class="btns">${state.meta.appStages.filter((s) => s !== a.stage).map((s) =>
          html`<button class="btn sm ${['rejected', 'dropped'].includes(s) ? 'danger' : ''}" data-stage="${s}">${STAGE_LABEL[s]}</button>`)}</div>
          ${!['joined', 'rejected', 'dropped'].includes(a.stage) ? html`<p><button class="btn primary sm" data-interview>📅 Schedule interview</button></p>` : ''}` : ''}
        <h3 style="margin-top:16px">Interviews</h3>
        ${a.interviews.length ? a.interviews.map((i) => html`<div style="margin-bottom:6px">${fdt(i.scheduled_at)} · ${label(i.mode)} ${i.round ? '· ' + i.round : ''} ${pill(i.status)} ${i.outcome ? pill(i.outcome === 'selected' ? 'joined' : i.outcome === 'rejected' ? 'rejected' : 'on_hold', label(i.outcome)) : ''}
          ${i.feedback ? html`<div class="small muted">${i.feedback}</div>` : ''}</div>`) : html`<p class="muted">None yet.</p>`}
      </div><div>
        <h3>Stage history</h3><ul class="timeline">${a.history.map((h) => html`<li><div class="meta">${fts(h.created_at)} · ${h.user_name || 'Website'}</div>
          <div>${h.from_stage ? html`${STAGE_LABEL[h.from_stage]} → ` : ''}<b>${STAGE_LABEL[h.to_stage]}</b></div>${h.note ? html`<div class="small muted">${h.note}</div>` : ''}</li>`)}</ul>
        <h3 style="margin-top:16px">Notes</h3><div id="app-tl"></div>
      </div></div>`,
  });
  timeline($('#app-tl', m.el), 'application', a.id);
  $('[data-close]', m.el)?.addEventListener('click', () => m.close());
  $$('[data-stage]', m.el).forEach((b) => { b.onclick = async () => {
    if (await changeStage(a, b.dataset.stage)) { m.close(); onChange?.(); }
  }; });
  $('[data-interview]', m.el)?.addEventListener('click', () => scheduleInterview(a, () => { m.close(); onChange?.(); }));
}

async function addCandidatesToJob(job, onDone) {
  const m = openModal({
    title: `Add candidates to “${job.title}”`, wide: true,
    body: html`<div class="filters"><input type="search" name="q" placeholder="Search by name, phone, qualification, specialty…" value="${job.specialty || ''}">
      <button class="btn" data-create>+ New candidate</button></div><div id="results" class="table-wrap"></div>`,
  });
  const inJob = new Set(job.applications.map((a) => a.candidate_id));
  const results = $('#results', m.el);
  const search = async () => {
    const qv = $('[name=q]', m.el).value.trim();
    const { rows } = await GET(`/candidates?status=active&limit=30&q=${encodeURIComponent(qv)}`);
    results.innerHTML = String(html`<table><thead><tr><th>Name</th><th>Qualification</th><th>Exp</th><th>Location</th><th>Expected</th><th></th></tr></thead><tbody>
      ${rows.length ? rows.map((c) => html`<tr><td><b>${c.name}</b><div class="small muted">${c.phone}</div></td><td>${c.qualification || c.specialty || '—'}</td>
        <td>${c.experience_years ?? '—'}</td><td>${c.current_location || '—'}</td><td>${lakh(c.expected_ctc)}</td>
        <td class="right">${inJob.has(c.id) ? html`<span class="muted">Added</span>` : html`<button class="btn sm primary" data-add="${c.id}">Add</button>`}</td></tr>`)
        : html`<tr><td colspan="6" class="empty">No matching active candidates. Try a different search or create a new candidate.</td></tr>`}</tbody></table>`);
    $$('[data-add]', results).forEach((b) => { b.onclick = async () => {
      try {
        await POST('/applications', { job_id: job.id, candidate_id: Number(b.dataset.add) });
        inJob.add(Number(b.dataset.add));
        b.replaceWith(Object.assign(document.createElement('span'), { className: 'green', textContent: '✓ Added' }));
        onDone?.();
      } catch (e) { fail(e); }
    }; });
  };
  let t;
  $('[name=q]', m.el).oninput = () => { clearTimeout(t); t = setTimeout(search, 300); };
  $('[data-create]', m.el).onclick = async () => {
    const r = await candidateForm({ specialty: job.specialty, qualification: job.qualification });
    if (r) {
      await POST('/applications', { job_id: job.id, candidate_id: r.id }).catch(fail);
      inJob.add(r.id);
      onDone?.();
      search();
    }
  };
  search();
}

async function jobPage(view, { id }) {
  const j = await GET(`/jobs/${id}`);
  const w = can('pipeline', 'write');
  const closed = j.applications.filter((a) => ['rejected', 'dropped'].includes(a.stage));
  view.innerHTML = String(html`
    <div class="crumbs"><a href="#/jobs">Job orders</a> / <a href="#/clients/${j.client_id}">${j.client_name}</a></div>
    <div class="page-head"><h1>${j.title}</h1>${pill(j.status)} ${j.urgent ? pill('urgent', 'Urgent') : ''} ${pill(j.engagement_model)}<div class="spacer"></div>
      ${can('jobs', 'write') ? html`<button class="btn" data-edit>Edit</button>` : ''}
      ${w && j.status === 'open' ? html`<button class="btn primary" data-add>+ Add candidates</button>` : ''}</div>
    <div class="card" style="margin-bottom:16px"><dl class="facts" style="grid-template-columns:repeat(auto-fill,minmax(110px,max-content) minmax(140px,1fr))">
      <dt>Openings</dt><dd>${j.openings} (${j.applications.filter((a) => a.stage === 'joined').length} joined)</dd>
      <dt>Experience</dt><dd>${expRange(j) || '—'}</dd><dt>Salary</dt><dd>${salRange(j) || '—'}</dd>
      <dt>Location</dt><dd>${j.location || '—'}</dd><dt>Shift</dt><dd>${j.shift || '—'}</dd><dt>Qualification</dt><dd>${j.qualification || '—'}</dd>
      <dt>Recruiters</dt><dd>${j.assignees.map((a) => a.name).join(', ') || html`<span class="red">Unassigned</span>`}</dd>
      <dt>Fee</dt><dd>${j.fixed_fee ? inr(j.fixed_fee) : j.fee_percent != null ? j.fee_percent + '% of CTC' : 'Default'}</dd>
      <dt>Website</dt><dd>${j.is_public ? 'Listed' : 'Hidden'}</dd></dl>
      ${j.description ? html`<p style="white-space:pre-wrap;margin:12px 0 0">${j.description}</p>` : ''}</div>
    <h2>Pipeline</h2>
    <div class="board" id="board">${BOARD_STAGES.map((s) => {
      const items = j.applications.filter((a) => a.stage === s);
      return html`<div class="col" data-stage="${s}"><div class="col-head">${STAGE_LABEL[s]} <span class="muted">${items.length}</span></div>
        ${items.map((a) => html`<div class="kcard" draggable="${w}" data-app="${a.id}"><div class="t">${a.candidate_name}</div>
          <div class="s">${[a.qualification, a.experience_years != null ? a.experience_years + ' yrs' : null].filter(Boolean).join(' · ')}</div>
          <div class="s">${[a.current_location, a.expected_ctc ? 'exp ' + lakh(a.expected_ctc) : null, a.notice_days != null ? a.notice_days + 'd notice' : null].filter(Boolean).join(' · ')}</div>
          ${a.next_interview ? html`<div class="s amber">📅 ${fdt(a.next_interview)}</div>` : ''}</div>`)}</div>`;
    })}</div>
    ${closed.length ? html`<details class="card" style="margin-top:12px"><summary><b>Rejected / dropped (${closed.length})</b></summary>
      <table style="margin-top:8px"><tbody>${closed.map((a) => html`<tr class="click" data-app="${a.id}"><td>${a.candidate_name}</td><td>${pill(a.stage)}</td><td class="muted">${a.rejection_reason || ''}</td></tr>`)}</tbody></table></details>` : ''}
    <div class="card" style="margin-top:16px"><h2>Job activity</h2><div id="tl"></div></div>`);
  const reload = () => jobPage(view, { id });
  timeline($('#tl', view), 'job', j.id);
  $$('[data-app]', view).forEach((c) => { c.onclick = () => openApplication(c.dataset.app, reload); });
  let dragId = null;
  $$('.kcard', view).forEach((c) => { c.ondragstart = (e) => { dragId = c.dataset.app; e.dataTransfer.effectAllowed = 'move'; }; });
  $$('#board .col', view).forEach((col) => {
    col.ondragover = (e) => { e.preventDefault(); col.classList.add('drag-over'); };
    col.ondragleave = () => col.classList.remove('drag-over');
    col.ondrop = async (e) => {
      e.preventDefault();
      col.classList.remove('drag-over');
      const a = j.applications.find((x) => String(x.id) === dragId);
      if (!a || a.stage === col.dataset.stage) return;
      if (col.dataset.stage === 'interview') {
        return scheduleInterview(a, reload);
      }
      const full = await GET(`/applications/${a.id}`);
      if (await changeStage(full, col.dataset.stage)) reload();
    };
  });
  $('[data-edit]', view)?.addEventListener('click', async () => { if (await jobForm({}, j)) reload(); });
  $('[data-add]', view)?.addEventListener('click', () => addCandidatesToJob(j, () => { clearTimeout(view._r); view._r = setTimeout(reload, 50); }));
}

// ---------------- Candidates ----------------
function candidateFields() {
  return [
    { name: 'name', label: 'Full name', required: true },
    { name: 'phone', label: 'Mobile', type: 'tel', required: true },
    { name: 'email', label: 'Email', type: 'email' },
    { name: 'specialty', label: 'Specialty / role', placeholder: 'e.g. ICU Nurse, Endodontist, RMO' },
    { name: 'qualification', label: 'Qualification', placeholder: 'e.g. MBBS, MDS, B.Sc Nursing, GNM' },
    { name: 'experience_years', label: 'Experience (years)', type: 'number', min: 0, step: '0.5' },
    { name: 'current_location', label: 'Current location' },
    { name: 'preferred_locations', label: 'Preferred locations' },
    { name: 'council_reg_no', label: 'Council registration no.', placeholder: 'MCI/NMC, DCI, Nursing Council…' },
    { name: 'council_reg_valid_till', label: 'Registration valid till', type: 'date' },
    { name: 'current_ctc', label: 'Current CTC (₹/year)', type: 'number', min: 0 },
    { name: 'expected_ctc', label: 'Expected CTC (₹/year)', type: 'number', min: 0 },
    { name: 'notice_days', label: 'Notice period (days)', type: 'number', min: 0 },
    { name: 'source', label: 'Source', type: 'select', options: state.meta.candidateSources },
    { name: 'status', label: 'Status', type: 'select', required: true, options: [['active', 'Active'], ['placed', 'Placed'], ['inactive', 'Inactive'], ['blacklisted', 'Blacklisted']] },
    { name: 'consent', label: 'Candidate consented to data processing (DPDP)', type: 'checkbox' },
    { name: 'notes', label: 'Notes', type: 'textarea', full: true },
  ];
}

export async function candidateForm(values = {}, existing = null) {
  return formModal({
    title: existing ? 'Edit candidate' : 'New candidate', wide: true, fields: candidateFields(),
    values: existing || { status: 'active', consent: true, ...values },
    onSubmit: async (d) => {
      if (existing) return PATCH(`/candidates/${existing.id}`, diff(existing, d));
      try {
        const r = await POST('/candidates', d);
        if (r.warning) toast(r.warning, 'error');
        else toast('Candidate added');
        return r;
      } catch (e) {
        if (e.data?.existing_id) {
          if (confirm(`${e.message}.\n\nOpen the existing profile?`)) { navigate(`#/candidates/${e.data.existing_id}`); return { id: e.data.existing_id, existing: true }; }
        }
        throw e;
      }
    },
  });
}

async function candidatesPage(view, _p, query) {
  const limit = 50;
  const offset = Number(query.offset || 0);
  const filters = ['q', 'specialty', 'status', 'source', 'location', 'exp_min', 'exp_max'];
  const params = new URLSearchParams({ limit, offset });
  filters.forEach((f) => { if (query[f]) params.set(f, query[f]); });
  const [{ total, rows }, specialties] = await Promise.all([GET(`/candidates?${params}`), GET('/candidates/specialties')]);
  const w = can('candidates', 'write');
  view.innerHTML = String(html`
    <div class="page-head"><h1>Candidates</h1><span class="muted">${total}</span><div class="spacer"></div>
      ${w ? html`<button class="btn" data-import>Import CSV</button><a class="btn" href="/api/candidates/export.csv">Export</a><button class="btn primary" data-new>+ New candidate</button>` : ''}</div>
    <form class="filters" id="cf">
      <input type="search" name="q" placeholder="Search name, phone, email, qualification, reg. no…" value="${query.q || ''}">
      <select name="specialty"><option value="">All specialties</option>${specialties.map((s) => html`<option ${query.specialty === s.specialty ? raw('selected') : ''}>${s.specialty}</option>`)}</select>
      <input name="location" placeholder="Location" value="${query.location || ''}" style="min-width:120px">
      <input name="exp_min" type="number" placeholder="Min exp" value="${query.exp_min || ''}" style="min-width:90px;width:90px">
      <input name="exp_max" type="number" placeholder="Max exp" value="${query.exp_max || ''}" style="min-width:90px;width:90px">
      <select name="status"><option value="">Any status</option>${['active', 'placed', 'inactive', 'blacklisted'].map((s) => html`<option value="${s}" ${query.status === s ? raw('selected') : ''}>${label(s)}</option>`)}</select>
      <select name="source"><option value="">Any source</option>${state.meta.candidateSources.concat('Import').map((s) => html`<option ${query.source === s ? raw('selected') : ''}>${s}</option>`)}</select>
      <button class="btn">Filter</button></form>
    <div class="card table-wrap"><table><thead><tr><th>Name</th><th>Specialty / qualification</th><th class="num">Exp</th><th>Location</th><th class="num">Expected</th><th>Notice</th><th>Registration</th><th>Status</th><th>Updated</th></tr></thead>
      <tbody>${rows.length ? rows.map((c) => html`<tr class="click" data-id="${c.id}"><td><b>${c.name}</b> ${c.has_resume ? html`<span title="Resume on file">📄</span>` : ''}<div class="small muted">${c.phone}</div></td>
        <td>${c.specialty || '—'}<div class="small muted">${c.qualification || ''}</div></td><td class="num">${c.experience_years ?? '—'}</td><td>${c.current_location || '—'}</td>
        <td class="num">${lakh(c.expected_ctc)}</td><td>${c.notice_days != null ? c.notice_days + 'd' : '—'}</td>
        <td>${c.council_reg_no || '—'}${c.council_reg_valid_till && c.council_reg_valid_till < todayStr() ? html` <span class="pill red">Expired</span>` : ''}</td>
        <td>${pill(c.status)} ${c.active_apps ? html`<span class="pill blue">${c.active_apps} active</span>` : ''}</td><td class="small">${fts(c.updated_at).split(',')[0]}</td></tr>`)
        : html`<tr><td colspan="9" class="empty">No candidates match.</td></tr>`}</tbody></table></div>
    ${total > limit ? html`<div class="btns" style="margin-top:12px;justify-content:center">
      <button class="btn sm" data-page="${offset - limit}" ${offset === 0 ? raw('disabled') : ''}>← Previous</button>
      <span class="muted" style="align-self:center">${offset + 1}–${Math.min(offset + limit, total)} of ${total}</span>
      <button class="btn sm" data-page="${offset + limit}" ${offset + limit >= total ? raw('disabled') : ''}>Next →</button></div>` : ''}`);
  const go = (nq) => { setQuery(nq); candidatesPage(view, _p, nq); };
  const form = $('#cf', view);
  form.onsubmit = (e) => { e.preventDefault(); go(Object.fromEntries(filters.map((f) => [f, form.elements[f].value.trim()]))); };
  form.querySelectorAll('select').forEach((s) => { s.onchange = () => form.requestSubmit(); });
  $$('tr.click', view).forEach((tr) => { tr.onclick = () => navigate(`#/candidates/${tr.dataset.id}`); });
  $$('[data-page]', view).forEach((b) => { b.onclick = () => go({ ...query, offset: b.dataset.page }); });
  $('[data-new]', view)?.addEventListener('click', async () => { const r = await candidateForm(); if (r && !r.existing) navigate(`#/candidates/${r.id}`); });
  $('[data-import]', view)?.addEventListener('click', importCsv);
}

function importCsv() {
  const m = openModal({
    title: 'Import candidates from CSV',
    body: html`<p class="muted">Upload a CSV exported from Google Sheets or Excel. Required columns: <b>name</b> and <b>phone</b>.
      Recognised columns include email, specialty, qualification, experience, location, council_reg_no, expected_ctc, notice_days, source, notes.
      Existing phone numbers are skipped unless you tick “update existing”.</p>
      <input type="file" accept=".csv,text/csv" name="file"><p><label class="check"><input type="checkbox" name="upd"> Update existing candidates with the same phone</label></p>
      <div id="imp-res"></div>`,
    footer: html`<button class="btn primary" data-go>Import</button>`,
  });
  $('[data-go]', m.el).onclick = async (ev) => {
    const file = $('[name=file]', m.el).files[0];
    if (!file) return toast('Choose a CSV file first', 'error');
    const btn = ev.currentTarget;
    const out = $('#imp-res', m.el);
    const rows = parseCsv(await file.text());
    if (rows.length < 2) return toast('The file needs a header row and at least one data row', 'error');
    // Send the file in parts, so each request stays small and fast
    const total = { created: 0, updated: 0, skipped: 0, errors: [] };
    const PART = 200;
    btn.disabled = true;
    try {
      for (let i = 1; i < rows.length; i += PART) {
        out.textContent = `Importing rows ${i + 1}–${Math.min(i + PART, rows.length)} of ${rows.length}…`;
        const r = await POST('/candidates/import', { rows: [rows[0], ...rows.slice(i, i + PART)], first_row: i + 1, update_existing: $('[name=upd]', m.el).checked });
        total.created += r.created; total.updated += r.updated; total.skipped += r.skipped;
        total.errors.push(...r.errors);
      }
      toast('Import finished');
    } catch (e) {
      total.errors.unshift(`Stopped: ${e.message}`);
      fail(e);
    } finally {
      btn.disabled = false;
    }
    out.innerHTML = String(html`<div class="card"><b>${total.created}</b> created · <b>${total.updated}</b> updated · <b>${total.skipped}</b> skipped
      ${total.errors.length ? html`<ul class="small red">${total.errors.slice(0, 100).map((e) => html`<li>${e}</li>`)}</ul>` : ''}</div>`);
  };
}

/** Minimal RFC-4180 CSV parser (quoted fields may contain commas and line breaks). */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  text = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

async function candidatePage(view, { id }) {
  const c = await GET(`/candidates/${id}`);
  const w = can('candidates', 'write');
  const regExpired = c.council_reg_valid_till && c.council_reg_valid_till < todayStr();
  view.innerHTML = String(html`
    <div class="crumbs"><a href="#/candidates">Candidates</a></div>
    <div class="page-head"><h1>${c.name}</h1>${pill(c.status)}<div class="spacer"></div>
      ${w ? html`<button class="btn" data-edit>Edit</button>` : ''}
      ${can('pipeline', 'write') && c.status !== 'blacklisted' ? html`<button class="btn primary" data-tojob>+ Add to job</button>` : ''}</div>
    <div class="grid g-side"><div>
      <div class="card"><h2>Applications</h2><div class="table-wrap"><table><thead><tr><th>Job</th><th>Client</th><th>Stage</th><th>Recruiter</th><th>Updated</th></tr></thead>
        <tbody>${c.applications.length ? c.applications.map((a) => html`<tr class="click" data-job="${a.job_id}"><td>${a.job_title}</td><td>${a.client_name}</td>
          <td>${pill(a.stage)}${a.rejection_reason ? html`<div class="small muted">${a.rejection_reason}</div>` : ''}</td><td>${a.recruiter_name || 'Website'}</td><td>${fts(a.updated_at)}</td></tr>`)
          : html`<tr><td colspan="5" class="empty">Not in any job pipeline yet.</td></tr>`}</tbody></table></div></div>
      <div class="card"><h2>Calls, notes &amp; follow-ups</h2><div id="tl"></div></div>
    </div><div>
      <div class="card"><h3>Contact</h3><dl class="facts">
        <dt>Mobile</dt><dd><a href="tel:${c.phone}">${c.phone}</a> · <a href="https://wa.me/91${c.phone}" target="_blank" rel="noopener">WhatsApp</a></dd>
        <dt>Email</dt><dd>${c.email ? html`<a href="mailto:${c.email}">${c.email}</a>` : '—'}</dd>
        <dt>Location</dt><dd>${c.current_location || '—'}</dd><dt>Prefers</dt><dd>${c.preferred_locations || '—'}</dd></dl></div>
      <div class="card"><h3>Profile</h3><dl class="facts">
        <dt>Specialty</dt><dd>${c.specialty || '—'}</dd><dt>Qualification</dt><dd>${c.qualification || '—'}</dd>
        <dt>Experience</dt><dd>${c.experience_years != null ? c.experience_years + ' years' : '—'}</dd>
        <dt>Registration</dt><dd>${c.council_reg_no || '—'}${c.council_reg_valid_till ? html`<div class="small ${regExpired ? 'red' : 'muted'}">valid till ${fdate(c.council_reg_valid_till)}${regExpired ? ' – EXPIRED' : ''}</div>` : ''}</dd>
        <dt>Current CTC</dt><dd>${inr(c.current_ctc)}</dd><dt>Expected CTC</dt><dd>${inr(c.expected_ctc)}</dd>
        <dt>Notice</dt><dd>${c.notice_days != null ? c.notice_days + ' days' : '—'}</dd>
        <dt>Source</dt><dd>${c.source || '—'}</dd><dt>Owner</dt><dd>${c.owner_name || '—'}</dd>
        <dt>Consent</dt><dd>${c.consent ? '✓ Given' : html`<span class="amber">Not recorded</span>`}</dd>
        <dt>Added</dt><dd>${fts(c.created_at)}</dd></dl>
        ${c.notes ? html`<p style="white-space:pre-wrap">${c.notes}</p>` : ''}</div>
      <div class="card"><h3>Resume</h3>
        ${c.resume_name ? html`<p><a href="/api/candidates/${c.id}/resume" target="_blank" rel="noopener">📄 ${c.resume_name}</a></p>` : html`<p class="muted">No resume uploaded.</p>`}
        ${w ? html`<input type="file" accept=".pdf,.doc,.docx" data-resume><div class="small muted">PDF, DOC or DOCX, up to 8 MB.</div>` : ''}</div>
      ${state.user.role === 'admin' ? html`<div class="card"><h3>Data protection</h3><p class="small muted">Permanently erase this candidate and their resume (e.g. on a deletion request under the DPDP Act).</p><button class="btn sm danger" data-erase>Erase candidate</button></div>` : ''}
    </div></div>`);
  const reload = () => candidatePage(view, { id });
  timeline($('#tl', view), 'candidate', c.id);
  $$('[data-job]', view).forEach((tr) => { tr.onclick = () => navigate(`#/jobs/${tr.dataset.job}`); });
  $('[data-edit]', view)?.addEventListener('click', async () => { if (await candidateForm({}, c)) reload(); });
  $('[data-resume]', view)?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) return toast('File is larger than 8 MB', 'error');
    try {
      await api('PUT', `/candidates/${c.id}/resume`, file, { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) });
      toast('Resume uploaded');
      reload();
    } catch (ex) { fail(ex); }
  });
  $('[data-erase]', view)?.addEventListener('click', async () => {
    if (prompt(`Type ERASE to permanently delete ${c.name} and all their pipeline history.`) !== 'ERASE') return;
    try { await DEL(`/candidates/${c.id}`); toast('Candidate erased'); navigate('#/candidates'); } catch (e) { fail(e); }
  });
  $('[data-tojob]', view)?.addEventListener('click', async () => {
    const jobs = await GET('/jobs?status=open');
    const existing = new Set(c.applications.map((a) => a.job_id));
    const options = jobs.filter((j) => !existing.has(j.id)).map((j) => [j.id, `${j.title} – ${j.client_name}`]);
    if (!options.length) return toast('No other open jobs', 'error');
    const r = await formModal({ title: `Add ${c.name} to a job`, fields: [
      { name: 'job_id', label: 'Open job', type: 'select', required: true, options, numeric: true, full: true },
      { name: 'stage', label: 'Starting stage', type: 'select', required: true, options: [['sourced', 'Sourced'], ['screened', 'Screened'], ['submitted', 'Submitted to client']] },
      { name: 'note', label: 'Note', type: 'textarea', full: true }],
    values: { stage: 'screened' }, onSubmit: (d) => POST('/applications', { ...d, candidate_id: c.id }) });
    if (r) { toast('Added to pipeline'); reload(); }
  });
}

// ---------------- Interviews ----------------
function waReminder(i) {
  const text = `Dear ${i.candidate_name}, this is a reminder from Oxiv HR about your interview for ${i.job_title} at ${i.client_name} on ${fdt(i.scheduled_at)}${i.location ? ` (${i.location})` : ''}. Please confirm your attendance. All the best!`;
  return `https://wa.me/91${i.phone}?text=${encodeURIComponent(text)}`;
}

async function interviewsPage(view, _p, query) {
  const from = query.from || todayStr();
  const to = query.to || todayStr(14);
  const list = await GET(`/interviews?from=${from}&to=${to}${query.mine ? '&mine=1' : ''}`);
  const byDay = {};
  list.forEach((i) => { (byDay[i.scheduled_at.slice(0, 10)] ||= []).push(i); });
  const w = can('pipeline', 'write');
  view.innerHTML = String(html`
    <div class="page-head"><h1>Interviews</h1><span class="muted">${list.length}</span></div>
    <form class="filters" id="if"><label class="check">From <input type="date" name="from" value="${from}"></label>
      <label class="check">To <input type="date" name="to" value="${to}"></label>
      <label class="check"><input type="checkbox" name="mine" ${query.mine ? raw('checked') : ''}> My candidates</label>
      <button class="btn">Show</button>
      <button class="btn" type="button" data-range="${todayStr(-30)}|${todayStr(-1)}">Past 30 days</button></form>
    ${Object.keys(byDay).length ? Object.entries(byDay).map(([day, items]) => html`<div class="card"><h2>${day === todayStr() ? 'Today' : day === todayStr(1) ? 'Tomorrow' : ''} ${fdate(day)}</h2>
      <div class="table-wrap"><table><tbody>${items.map((i) => html`<tr><td class="nowrap"><b>${new Date(i.scheduled_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</b></td>
        <td><a href="#/candidates/${i.candidate_id}">${i.candidate_name}</a><div class="small muted">${i.phone}</div></td>
        <td><a href="#/jobs/${i.job_id}">${i.job_title}</a><div class="small muted">${i.client_name}</div></td>
        <td>${label(i.mode)}${i.round ? html`<div class="small muted">${i.round}</div>` : ''}${i.location ? html`<div class="small muted">${i.location}</div>` : ''}</td>
        <td>${pill(i.status)} ${i.outcome ? html`<span class="pill">${label(i.outcome)}</span>` : ''}${i.feedback ? html`<div class="small muted">${i.feedback}</div>` : ''}</td>
        <td>${i.recruiter_name || ''}</td>
        <td class="right nowrap"><a class="btn sm" href="${waReminder(i)}" target="_blank" rel="noopener">💬 Remind</a>
          ${w ? html` <button class="btn sm" data-iv="${i.id}">Update</button>` : ''}</td></tr>`)}</tbody></table></div></div>`)
      : html`<div class="card empty">No interviews in this period.</div>`}`);
  const form = $('#if', view);
  const go = (nq) => { setQuery(nq); interviewsPage(view, _p, nq); };
  form.onsubmit = (e) => { e.preventDefault(); go({ from: form.elements.from.value, to: form.elements.to.value, mine: form.elements.mine.checked ? '1' : '' }); };
  $('[data-range]', view).onclick = (e) => { const [f, t] = e.target.dataset.range.split('|'); go({ ...query, from: f, to: t }); };
  $$('[data-iv]', view).forEach((b) => { b.onclick = async () => {
    const i = list.find((x) => String(x.id) === b.dataset.iv);
    const r = await formModal({ title: `Interview – ${i.candidate_name}`, fields: [
      { name: 'status', label: 'Status', type: 'select', required: true, options: [['scheduled', 'Scheduled'], ['completed', 'Completed'], ['no_show', 'No show'], ['cancelled', 'Cancelled']] },
      { name: 'outcome', label: 'Outcome', type: 'select', options: [['selected', 'Selected'], ['rejected', 'Rejected'], ['on_hold', 'On hold']] },
      { name: 'scheduled_at', label: 'Date & time (to reschedule)', type: 'datetime-local' },
      { name: 'location', label: 'Venue / link' },
      { name: 'feedback', label: 'Client feedback', type: 'textarea', full: true }],
    values: { ...i, scheduled_at: i.scheduled_at.slice(0, 16) },
    intro: 'Selected or rejected outcomes automatically move the candidate in the job pipeline.',
    onSubmit: (d) => PATCH(`/interviews/${i.id}`, diff({ ...i, scheduled_at: i.scheduled_at.slice(0, 16) }, d)) });
    if (r) interviewsPage(view, _p, query);
  }; });
}

// ---------------- Placements ----------------
async function placementsPage(view, _p, query) {
  const list = await GET(`/placements${query.status ? '?status=' + query.status : ''}`);
  const t = todayStr();
  const canInvoice = can('invoices', 'write');
  view.innerHTML = String(html`
    <div class="page-head"><h1>Placements</h1><span class="muted">${list.length}</span></div>
    <div class="filters"><select name="status"><option value="">All</option>${['offered', 'joined', 'dropped'].map((s) => html`<option value="${s}" ${query.status === s ? raw('selected') : ''}>${label(s)}</option>`)}</select></div>
    <div class="card table-wrap"><table><thead><tr><th>Candidate</th><th>Job / client</th><th>Status</th><th class="num">Annual CTC</th><th class="num">Fee</th><th>Joining</th><th>Guarantee</th><th>Recruiter</th><th>Invoice</th></tr></thead>
    <tbody>${list.length ? list.map((p) => html`<tr><td><a href="#/candidates/${p.candidate_id}">${p.candidate_name}</a></td>
      <td><a href="#/jobs/${p.job_id}">${p.job_title}</a><div class="small muted">${p.client_name}</div></td>
      <td>${pill(p.status === 'offered' ? 'offered' : p.status)}</td><td class="num">${inr(p.annual_ctc)}</td><td class="num">${inr(p.fee_amount)}</td><td>${fdate(p.joining_date)}</td>
      <td>${p.status === 'joined' && p.guarantee_until ? (p.guarantee_until >= t ? html`<span class="amber">till ${fdate(p.guarantee_until)}</span>` : html`<span class="green">✓ Completed</span>`)
        : p.status === 'dropped' && p.guarantee_until && p.joining_date ? html`<span class="red">Replacement may be due</span>` : '—'}</td>
      <td>${p.recruiter_name || '—'}</td>
      <td>${p.invoice_id ? html`<a href="#/invoices/${p.invoice_id}">${p.invoice_number}</a>` : p.status === 'joined' ? (canInvoice ? html`<button class="btn sm primary" data-inv="${p.id}">Raise invoice</button>` : html`<span class="amber">Not invoiced</span>`) : '—'}</td></tr>`)
      : html`<tr><td colspan="9" class="empty">No placements yet.</td></tr>`}</tbody></table></div>`);
  $('[name=status]', view).onchange = (e) => { const nq = { status: e.target.value }; setQuery(nq); placementsPage(view, _p, nq); };
  $$('[data-inv]', view).forEach((b) => { b.onclick = async () => {
    const p = list.find((x) => String(x.id) === b.dataset.inv);
    const choice = await chooseInvoiceType(`Invoice ${p.client_name} for ${p.candidate_name}`);
    if (!choice) return;
    try { const r = await POST(`/placements/${p.id}/invoice`, choice); toast('Draft invoice created'); navigate(`#/invoices/${r.id}`); } catch (e) { fail(e); }
  }; });
}

export default function registerRecruit() {
  route('/jobs', jobsPage);
  route('/jobs/:id', jobPage);
  route('/candidates', candidatesPage);
  route('/candidates/:id', candidatePage);
  route('/interviews', interviewsPage);
  route('/placements', placementsPage);
}
