import {
  state, html, $, $$, GET, POST, PATCH, DEL, can, route, navigate, formModal, toast, fail, diff, timeline, pill, setQuery,
  inr, fdate, label, todayStr, STAGE_LABEL,
} from './core.js';
import { jobForm } from './recruit.js';

const salesUsers = () => state.users.filter((u) => u.active && ['sales', 'admin'].includes(u.role)).map((u) => [u.id, u.name]);
const allUsers = () => state.users.filter((u) => u.active).map((u) => [u.id, u.name]);

// ---------------- Deals ----------------
async function dealFields() {
  const clients = await GET('/clients');
  return [
    { name: 'title', label: 'Requirement / deal title', required: true, full: true, placeholder: 'e.g. 10 ICU nurses – annual staffing contract' },
    { name: 'org_name', label: 'Hospital / organisation', required: true },
    { name: 'client_id', label: 'Existing client (if any)', type: 'select', options: clients.map((c) => [c.id, c.name]) },
    { name: 'contact_name', label: 'Contact person' },
    { name: 'phone', label: 'Phone', type: 'tel' },
    { name: 'email', label: 'Email', type: 'email' },
    { name: 'city', label: 'City' },
    { name: 'source', label: 'Lead source', type: 'select', options: state.meta.leadSources },
    { name: 'value', label: 'Estimated value (₹)', type: 'number', min: 0 },
    { name: 'expected_close', label: 'Expected close', type: 'date' },
    { name: 'owner_id', label: 'Owner', type: 'select', options: salesUsers(), numeric: true },
    { name: 'stage', label: 'Stage', type: 'select', options: state.meta.dealStages.map((s) => [s, STAGE_LABEL[s]]), required: true },
    { name: 'notes', label: 'Notes', type: 'textarea', full: true },
  ];
}

export async function newDeal(values = {}) {
  return formModal({
    title: 'New lead / deal', fields: await dealFields(), values: { stage: 'new', owner_id: state.user.id, ...values },
    onSubmit: async (d) => {
      const r = await POST('/deals', d);
      toast('Deal created');
      return r;
    },
  });
}

async function moveDeal(deal, stage) {
  const body = { stage };
  if (stage === 'lost') {
    const r = await formModal({
      title: `Mark ${deal.org_name} as lost`, submitLabel: 'Mark lost',
      fields: [{ name: 'lost_reason', label: 'Why was it lost?', required: true, full: true, placeholder: 'e.g. Price, went with competitor, requirement closed' }],
      onSubmit: async (d) => d,
    });
    if (!r) return false;
    body.lost_reason = r.lost_reason;
  }
  try {
    const r = await PATCH(`/deals/${deal.id}`, body);
    if (stage === 'won') toast(`Won! ${deal.client_id ? 'Client' : 'New client account'} ready – create the job order next.`);
    return r;
  } catch (e) { fail(e); return false; }
}

async function dealsPage(view, _p, query) {
  const mode = query.view || 'board';
  const deals = await GET(`/deals?${new URLSearchParams({ ...(query.q && { q: query.q }), ...(query.mine && { mine: '1' }) })}`);
  const open = deals.filter((d) => !['won', 'lost'].includes(d.stage));
  const pipelineValue = open.reduce((a, d) => a + (d.value || 0), 0);
  view.innerHTML = String(html`
    <div class="page-head"><h1>Deals &amp; Leads</h1><span class="muted">${open.length} open · ${inr(pipelineValue)} pipeline</span><div class="spacer"></div>
      ${can('deals', 'write') ? html`<button class="btn primary" data-new>+ New lead</button>` : ''}</div>
    <div class="filters">
      <input type="search" name="q" placeholder="Search organisation, contact, phone…" value="${query.q || ''}">
      <label class="check"><input type="checkbox" name="mine" ${query.mine ? 'checked' : ''}> My deals only</label>
      <div class="spacer" style="flex:1"></div>
      <div class="btns"><button class="btn sm ${mode === 'board' ? 'primary' : ''}" data-mode="board">Board</button><button class="btn sm ${mode === 'list' ? 'primary' : ''}" data-mode="list">List</button></div>
    </div>
    <div id="deals"></div>`);
  const container = $('#deals', view);
  if (mode === 'board') {
    container.innerHTML = String(html`<div class="board">${state.meta.dealStages.map((s) => {
      const items = deals.filter((d) => d.stage === s);
      const shown = ['won', 'lost'].includes(s) ? items.slice(0, 15) : items;
      return html`<div class="col" data-stage="${s}"><div class="col-head">${STAGE_LABEL[s]} <span class="muted">${items.length}${items.length ? html` · ${inr(items.reduce((a, d) => a + (d.value || 0), 0))}` : ''}</span></div>
        ${shown.map((d) => html`<div class="kcard" draggable="${can('deals', 'write')}" data-id="${d.id}">
          <div class="t">${d.org_name}</div><div class="s">${d.title}</div>
          <div class="s">${d.value ? inr(d.value) + ' · ' : ''}${d.owner_name || 'Unassigned'}</div>
          ${d.next_followup ? html`<div class="s ${d.next_followup.slice(0, 10) < todayStr() ? 'red' : ''}">⏰ ${fdate(d.next_followup)}</div>` : ''}</div>`)}
      </div>`;
    })}</div>`);
    let dragId = null;
    $$('.kcard', container).forEach((c) => {
      c.onclick = () => navigate(`#/deals/${c.dataset.id}`);
      c.ondragstart = (e) => { dragId = c.dataset.id; e.dataTransfer.effectAllowed = 'move'; };
    });
    $$('.col', container).forEach((col) => {
      col.ondragover = (e) => { e.preventDefault(); col.classList.add('drag-over'); };
      col.ondragleave = () => col.classList.remove('drag-over');
      col.ondrop = async (e) => {
        e.preventDefault();
        col.classList.remove('drag-over');
        const deal = deals.find((d) => String(d.id) === dragId);
        if (!deal || deal.stage === col.dataset.stage) return;
        if (await moveDeal(deal, col.dataset.stage)) dealsPage(view, _p, query);
      };
    });
  } else {
    container.innerHTML = String(html`<div class="card table-wrap"><table><thead><tr><th>Organisation</th><th>Deal</th><th>Stage</th><th class="num">Value</th><th>Owner</th><th>Source</th><th>Expected close</th></tr></thead>
      <tbody>${deals.length ? deals.map((d) => html`<tr class="click" data-id="${d.id}"><td><b>${d.org_name}</b><div class="small muted">${d.contact_name || ''} ${d.phone || ''}</div></td><td>${d.title}</td>
        <td>${pill(d.stage)}</td><td class="num">${inr(d.value)}</td><td>${d.owner_name || '—'}</td><td>${d.source || '—'}</td><td>${fdate(d.expected_close)}</td></tr>`)
        : html`<tr><td colspan="7" class="empty">No deals found.</td></tr>`}</tbody></table></div>`);
    $$('tr.click', container).forEach((tr) => { tr.onclick = () => navigate(`#/deals/${tr.dataset.id}`); });
  }
  const q = $('[name=q]', view);
  let t;
  q.oninput = () => { clearTimeout(t); t = setTimeout(() => { setQuery({ ...query, q: q.value }); dealsPage(view, _p, { ...query, q: q.value }).then(() => { const n = $('[name=q]', view); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 350); };
  $('[name=mine]', view).onchange = (e) => { const nq = { ...query, mine: e.target.checked ? '1' : '' }; setQuery(nq); dealsPage(view, _p, nq); };
  $$('[data-mode]', view).forEach((b) => { b.onclick = () => { const nq = { ...query, view: b.dataset.mode }; setQuery(nq); dealsPage(view, _p, nq); }; });
  $('[data-new]', view)?.addEventListener('click', async () => { const r = await newDeal(); if (r) navigate(`#/deals/${r.id}`); });
}

async function dealPage(view, { id }) {
  const d = await GET(`/deals/${id}`);
  const w = can('deals', 'write');
  view.innerHTML = String(html`
    <div class="crumbs"><a href="#/deals">Deals</a></div>
    <div class="page-head"><h1>${d.org_name}</h1>${pill(d.stage)}<div class="spacer"></div>
      ${w ? html`<button class="btn" data-edit>Edit</button>` : ''}
      ${d.stage === 'won' && can('jobs', 'write') && d.client_id ? html`<button class="btn primary" data-job>+ Create job order</button>` : ''}</div>
    ${w && !['won', 'lost'].includes(d.stage) ? html`<div class="card" style="margin-bottom:16px"><div class="btns">
      <span class="muted" style="align-self:center">Move to:</span>
      ${state.meta.dealStages.filter((s) => s !== d.stage).map((s) => html`<button class="btn sm" data-stage="${s}">${STAGE_LABEL[s]}</button>`)}</div></div>` : ''}
    <div class="grid g-side">
      <div><div class="card"><h2>Activity &amp; follow-ups</h2><div id="tl"></div></div></div>
      <div>
        <div class="card"><h3>Details</h3><dl class="facts">
          <dt>Requirement</dt><dd>${d.title}</dd>
          <dt>Value</dt><dd>${inr(d.value)}</dd>
          <dt>Contact</dt><dd>${d.contact_name || '—'}</dd>
          <dt>Phone</dt><dd>${d.phone ? html`<a href="tel:${d.phone}">${d.phone}</a> · <a href="https://wa.me/91${d.phone}" target="_blank" rel="noopener">WhatsApp</a>` : '—'}</dd>
          <dt>Email</dt><dd>${d.email ? html`<a href="mailto:${d.email}">${d.email}</a>` : '—'}</dd>
          <dt>City</dt><dd>${d.city || '—'}</dd>
          <dt>Source</dt><dd>${d.source || '—'}</dd>
          <dt>Owner</dt><dd>${d.owner_name || '—'}</dd>
          <dt>Expected close</dt><dd>${fdate(d.expected_close)}</dd>
          <dt>Client account</dt><dd>${d.client_id ? html`<a href="#/clients/${d.client_id}">${d.client_name}</a>` : '—'}</dd>
          ${d.stage === 'lost' ? html`<dt>Lost reason</dt><dd>${d.lost_reason}</dd>` : ''}
          <dt>Created</dt><dd>${fdate(d.created_at.slice(0, 10))}</dd>
        </dl>${d.notes ? html`<p style="white-space:pre-wrap">${d.notes}</p>` : ''}</div>
        ${d.jobs.length ? html`<div class="card"><h3>Job orders</h3>${d.jobs.map((j) => html`<div><a href="#/jobs/${j.id}">${j.title}</a> ${pill(j.status)}</div>`)}</div>` : ''}
      </div></div>`);
  timeline($('#tl', view), 'deal', d.id);
  $$('[data-stage]', view).forEach((b) => { b.onclick = async () => { if (await moveDeal(d, b.dataset.stage)) dealPage(view, { id }); }; });
  $('[data-edit]', view)?.addEventListener('click', async () => {
    const ok = await formModal({ title: 'Edit deal', fields: await dealFields(), values: d,
      onSubmit: (v) => {
        if (v.stage === 'lost' && v.stage !== d.stage) throw new Error('Use the “Lost” button to close a deal as lost, so the reason is recorded');
        return PATCH(`/deals/${d.id}`, diff(d, v));
      } });
    if (ok) dealPage(view, { id });
  });
  $('[data-job]', view)?.addEventListener('click', async () => {
    const r = await jobForm({ client_id: d.client_id, deal_id: d.id, title: d.title });
    if (r) navigate(`#/jobs/${r.id}`);
  });
}

// ---------------- Clients ----------------
function clientFields() {
  return [
    { name: 'name', label: 'Client name', required: true, full: true },
    { name: 'type', label: 'Type', type: 'select', options: state.meta.clientTypes },
    { name: 'status', label: 'Status', type: 'select', options: [['prospect', 'Prospect'], ['active', 'Active'], ['inactive', 'Inactive']], required: true },
    { name: 'city', label: 'City' },
    { name: 'state', label: 'State (for GST)', type: 'select', options: state.meta.states },
    { name: 'address', label: 'Billing address', type: 'textarea', full: true, rows: 2 },
    { name: 'gstin', label: 'GSTIN' },
    { name: 'owner_id', label: 'Account owner', type: 'select', options: allUsers(), numeric: true },
    { name: 'engagement_model', label: 'Engagement model', type: 'select', options: [['permanent', 'Permanent recruitment'], ['contract', 'Payroll / contract staffing'], ['both', 'Both']] },
    { name: 'fee_percent', label: 'Placement fee (% of annual CTC)', type: 'number', step: '0.01', min: 0 },
    { name: 'fixed_fee', label: 'Or fixed fee per placement (₹)', type: 'number', min: 0 },
    { name: 'guarantee_days', label: 'Replacement guarantee (days)', type: 'number', min: 0 },
    { name: 'payment_terms_days', label: 'Payment terms (days)', type: 'number', min: 0 },
    { name: 'agreement_expiry', label: 'Agreement expiry', type: 'date' },
    { name: 'notes', label: 'Notes', type: 'textarea', full: true },
  ];
}

async function clientsPage(view, _p, query) {
  const params = new URLSearchParams({ ...(query.q && { q: query.q }), ...(query.status && { status: query.status }) });
  const clients = await GET(`/clients?${params}`);
  view.innerHTML = String(html`
    <div class="page-head"><h1>Clients</h1><span class="muted">${clients.length}</span><div class="spacer"></div>
      ${can('clients', 'write') ? html`<button class="btn primary" data-new>+ New client</button>` : ''}</div>
    <div class="filters"><input type="search" name="q" placeholder="Search name, city, GSTIN…" value="${query.q || ''}">
      <select name="status"><option value="">All statuses</option>${['active', 'prospect', 'inactive'].map((s) => html`<option value="${s}" ${query.status === s ? 'selected' : ''}>${label(s)}</option>`)}</select></div>
    <div class="card table-wrap"><table><thead><tr><th>Client</th><th>Type</th><th>City</th><th>Status</th><th>Fee terms</th><th class="num">Open jobs</th>${can('invoices') ? html`<th class="num">Outstanding</th>` : ''}<th>Owner</th><th>Agreement</th></tr></thead>
    <tbody>${clients.length ? clients.map((c) => html`<tr class="click" data-id="${c.id}"><td><b>${c.name}</b></td><td>${c.type || '—'}</td><td>${c.city || '—'}</td><td>${pill(c.status)}</td>
      <td>${c.fixed_fee ? inr(c.fixed_fee) + ' fixed' : c.fee_percent != null ? c.fee_percent + '%' : '—'}</td><td class="num">${c.open_jobs}</td>
      ${can('invoices') ? html`<td class="num">${c.outstanding ? inr(c.outstanding) : '—'}</td>` : ''}<td>${c.owner_name || '—'}</td>
      <td>${c.agreement_expiry ? html`<span class="${c.agreement_expiry < todayStr() ? 'red' : ''}">${fdate(c.agreement_expiry)}</span>` : '—'}</td></tr>`)
      : html`<tr><td colspan="9" class="empty">No clients yet.</td></tr>`}</tbody></table></div>`);
  $$('tr.click', view).forEach((tr) => { tr.onclick = () => navigate(`#/clients/${tr.dataset.id}`); });
  const go = (nq) => { setQuery(nq); clientsPage(view, _p, nq); };
  let t;
  $('[name=q]', view).oninput = (e) => { clearTimeout(t); t = setTimeout(() => go({ ...query, q: e.target.value }), 350); };
  $('[name=status]', view).onchange = (e) => go({ ...query, status: e.target.value });
  $('[data-new]', view)?.addEventListener('click', async () => {
    const r = await formModal({ title: 'New client', fields: clientFields(), wide: true,
      values: { status: 'active', guarantee_days: 90, payment_terms_days: 30, state: state.settings.company_state, owner_id: state.user.id, fee_percent: state.settings.default_fee_percent },
      onSubmit: (d) => POST('/clients', d) });
    if (r) navigate(`#/clients/${r.id}`);
  });
}

async function clientPage(view, { id }) {
  const c = await GET(`/clients/${id}`);
  const w = can('clients', 'write');
  view.innerHTML = String(html`
    <div class="crumbs"><a href="#/clients">Clients</a></div>
    <div class="page-head"><h1>${c.name}</h1>${pill(c.status)}<div class="spacer"></div>
      ${w ? html`<button class="btn" data-edit>Edit</button>` : ''}
      ${can('deals', 'write') ? html`<button class="btn" data-deal>+ New deal</button>` : ''}
      ${can('jobs', 'write') ? html`<button class="btn primary" data-job>+ New job order</button>` : ''}</div>
    <div class="grid g-side"><div>
      <div class="card"><h2>Job orders</h2><div class="table-wrap"><table><thead><tr><th>Title</th><th>Status</th><th class="num">Openings</th><th class="num">Candidates</th><th class="num">Joined</th><th>Created</th></tr></thead>
        <tbody>${c.jobs.length ? c.jobs.map((j) => html`<tr class="click" data-job-id="${j.id}"><td><b>${j.title}</b> ${j.urgent ? pill('urgent', 'Urgent') : ''}</td><td>${pill(j.status)}</td><td class="num">${j.openings}</td><td class="num">${j.applicants}</td><td class="num">${j.joined}</td><td>${fdate(j.created_at.slice(0, 10))}</td></tr>`)
          : html`<tr><td colspan="6" class="empty">No job orders yet.</td></tr>`}</tbody></table></div></div>
      ${c.invoices.length ? html`<div class="card"><h2>Invoices</h2><table><thead><tr><th>Number</th><th>Type</th><th>Date</th><th>Due</th><th class="num">Total</th><th>Status</th></tr></thead>
        <tbody>${c.invoices.map((i) => html`<tr class="click" data-inv="${i.id}"><td>${i.number}</td><td>${pill(i.type, i.type === 'regular' ? 'Regular' : 'GST')}</td><td>${fdate(i.issue_date)}</td><td>${fdate(i.due_date)}</td><td class="num">${inr(i.total)}</td><td>${pill(i.status)}</td></tr>`)}</tbody></table></div>` : ''}
      <div class="card"><h2>Activity</h2><div id="tl"></div></div>
    </div><div>
      <div class="card"><h3>Agreement</h3><dl class="facts">
        <dt>Type</dt><dd>${c.type || '—'}</dd>
        <dt>Model</dt><dd>${c.engagement_model ? label(c.engagement_model) : '—'}</dd>
        <dt>Fee</dt><dd>${c.fixed_fee ? inr(c.fixed_fee) + ' per placement' : c.fee_percent != null ? `${c.fee_percent}% of annual CTC` : '—'}</dd>
        <dt>Guarantee</dt><dd>${c.guarantee_days ?? '—'} days</dd>
        <dt>Payment terms</dt><dd>${c.payment_terms_days ?? '—'} days</dd>
        <dt>Expires</dt><dd>${fdate(c.agreement_expiry)}</dd>
        <dt>Owner</dt><dd>${c.owner_name || '—'}</dd>
      </dl></div>
      <div class="card"><h3>Billing</h3><dl class="facts">
        <dt>GSTIN</dt><dd>${c.gstin || '—'}</dd><dt>State</dt><dd>${c.state || '—'}</dd><dt>City</dt><dd>${c.city || '—'}</dd>
        <dt>Address</dt><dd style="white-space:pre-wrap">${c.address || '—'}</dd></dl></div>
      <div class="card"><div class="page-head" style="margin:0 0 8px"><h3 style="margin:0">Contacts</h3><div class="spacer"></div>${w ? html`<button class="btn sm" data-add-contact>+ Add</button>` : ''}</div>
        ${c.contacts.length ? c.contacts.map((p) => html`<div style="padding:8px 0;border-bottom:1px solid var(--line)"><b>${p.name}</b> <span class="muted">${p.designation || ''}</span>
          <div class="small">${p.phone ? html`<a href="tel:${p.phone}">${p.phone}</a> · ` : ''}${p.email ? html`<a href="mailto:${p.email}">${p.email}</a>` : ''}</div>
          ${w ? html`<div class="small"><a href="#" data-edit-contact="${p.id}">Edit</a> · <a href="#" class="red" data-del-contact="${p.id}">Remove</a></div>` : ''}</div>`) : html`<p class="muted">No contacts.</p>`}</div>
      ${c.deals.length ? html`<div class="card"><h3>Deals</h3>${c.deals.map((d) => html`<div style="margin-bottom:4px"><a href="#/deals/${d.id}">${d.title}</a> ${pill(d.stage)}</div>`)}</div>` : ''}
      ${c.notes ? html`<div class="card"><h3>Notes</h3><p style="white-space:pre-wrap;margin:0">${c.notes}</p></div>` : ''}
    </div></div>`);
  timeline($('#tl', view), 'client', c.id);
  const reload = () => clientPage(view, { id });
  $$('[data-job-id]', view).forEach((tr) => { tr.onclick = () => navigate(`#/jobs/${tr.dataset.jobId}`); });
  $$('[data-inv]', view).forEach((tr) => { tr.onclick = () => navigate(`#/invoices/${tr.dataset.inv}`); });
  $('[data-edit]', view)?.addEventListener('click', async () => {
    if (await formModal({ title: 'Edit client', fields: clientFields(), values: c, wide: true, onSubmit: (d) => PATCH(`/clients/${c.id}`, diff(c, d)) })) reload();
  });
  $('[data-job]', view)?.addEventListener('click', async () => { const r = await jobForm({ client_id: c.id }); if (r) navigate(`#/jobs/${r.id}`); });
  $('[data-deal]', view)?.addEventListener('click', async () => {
    const r = await newDeal({ client_id: c.id, org_name: c.name, city: c.city, source: 'Existing Client' });
    if (r) navigate(`#/deals/${r.id}`);
  });
  const contactFields = [
    { name: 'name', label: 'Name', required: true }, { name: 'designation', label: 'Designation', placeholder: 'e.g. HR Manager, Medical Director' },
    { name: 'phone', label: 'Phone', type: 'tel' }, { name: 'email', label: 'Email', type: 'email' }];
  $('[data-add-contact]', view)?.addEventListener('click', async () => {
    if (await formModal({ title: 'Add contact', fields: contactFields, onSubmit: (d) => POST(`/clients/${c.id}/contacts`, d) })) reload();
  });
  $$('[data-edit-contact]', view).forEach((a) => { a.onclick = async (e) => {
    e.preventDefault();
    const p = c.contacts.find((x) => String(x.id) === a.dataset.editContact);
    if (await formModal({ title: 'Edit contact', fields: contactFields, values: p, onSubmit: (d) => PATCH(`/contacts/${p.id}`, diff(p, d)) })) reload();
  }; });
  $$('[data-del-contact]', view).forEach((a) => { a.onclick = async (e) => {
    e.preventDefault();
    if (confirm('Remove this contact?')) { await DEL(`/contacts/${a.dataset.delContact}`).catch(fail); reload(); }
  }; });
}

export default function registerSales() {
  route('/deals', dealsPage);
  route('/deals/:id', dealPage);
  route('/clients', clientsPage);
  route('/clients/:id', clientPage);
}
