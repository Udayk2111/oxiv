import { state, html, raw, $, $$, GET, POST, PATCH, can, route, navigate, openModal, formModal, toast, fail, pill, setQuery, inr, inr2, fdate, todayStr, amountInWords, label } from './core.js';

async function invoicesPage(view, _p, query) {
  const params = new URLSearchParams({ ...(query.status && { status: query.status }), ...(query.type && { type: query.type }) });
  const list = await GET(`/invoices?${params}`);
  const sum = (f) => list.filter(f).reduce((a, i) => a + i.total, 0);
  view.innerHTML = String(html`
    <div class="page-head"><h1>Invoices</h1><div class="spacer"></div>${can('invoices', 'write') ? html`<button class="btn primary" data-new>+ New invoice</button>` : ''}</div>
    <div class="kpis">
      <div class="kpi"><div class="label">Outstanding (sent)</div><div class="value">${inr(sum((i) => i.status === 'sent'))}</div></div>
      <div class="kpi alert"><div class="label">Overdue</div><div class="value">${inr(sum((i) => i.status === 'sent' && i.days_overdue > 0))}</div></div>
      <div class="kpi"><div class="label">Drafts</div><div class="value">${list.filter((i) => i.status === 'draft').length}</div></div>
    </div>
    <div class="filters"><select name="status"><option value="">Any status</option>${['draft', 'sent', 'overdue', 'paid', 'cancelled'].map((s) => html`<option value="${s}" ${query.status === s ? raw('selected') : ''}>${label(s)}</option>`)}</select>
      <select name="type"><option value="">GST &amp; regular</option>${Object.entries(TYPE_LABEL).map(([k, v]) => html`<option value="${k}" ${query.type === k ? raw('selected') : ''}>${v} invoices</option>`)}</select></div>
    <div class="card table-wrap"><table><thead><tr><th>Number</th><th>Type</th><th>Client</th><th>Date</th><th>Due</th><th class="num">Taxable</th><th class="num">GST</th><th class="num">Total</th><th>Status</th></tr></thead>
    <tbody>${list.length ? list.map((i) => html`<tr class="click" data-id="${i.id}"><td><b>${i.number}</b></td><td>${typePill(i.type)}</td><td>${i.client_name}</td><td>${fdate(i.issue_date)}</td>
      <td>${fdate(i.due_date)}${i.status === 'sent' && i.days_overdue > 0 ? html`<div class="small red">${i.days_overdue} days overdue</div>` : ''}</td>
      <td class="num">${inr(i.subtotal)}</td><td class="num">${i.type === 'regular' ? '—' : inr(i.cgst + i.sgst + i.igst)}</td><td class="num"><b>${inr(i.total)}</b></td>
      <td>${pill(i.status === 'sent' && i.days_overdue > 0 ? 'overdue' : i.status)}${i.paid_on ? html`<div class="small muted">${fdate(i.paid_on)}</div>` : ''}</td></tr>`)
      : html`<tr><td colspan="9" class="empty">No invoices.</td></tr>`}</tbody></table></div>`);
  const go = (nq) => { setQuery(nq); invoicesPage(view, _p, nq); };
  $('[name=status]', view).onchange = (e) => go({ ...query, status: e.target.value });
  $('[name=type]', view).onchange = (e) => go({ ...query, type: e.target.value });
  $$('tr.click', view).forEach((tr) => { tr.onclick = () => navigate(`#/invoices/${tr.dataset.id}`); });
  $('[data-new]', view)?.addEventListener('click', manualInvoice);
}

async function manualInvoice() {
  const clients = await GET('/clients');
  const gstNote = `GST at ${state.settings.gst_rate || 18}% is added automatically: CGST + SGST if the client is in ${state.settings.company_state || 'your state'}, otherwise IGST.`;
  const regularNote = 'No GST is added – the invoice total is the sum of the line items. Uses its own number series.';
  const m = openModal({
    title: 'New invoice', wide: true,
    body: html`<div class="err hidden"></div><div class="form-grid">
      <label class="f"><span>Client <span class="req">*</span></span><select name="client_id"><option value="">—</option>${clients.map((c) => html`<option value="${c.id}">${c.name}</option>`)}</select></label>
      <label class="f"><span>Invoice date</span><input type="date" name="issue_date" value="${todayStr()}"></label>
      <label class="f full"><span>Invoice type <span class="req">*</span></span><select name="type">
        <option value="gst">GST tax invoice (adds CGST/SGST or IGST)</option><option value="regular">Regular invoice (no GST)</option></select></label></div>
      <h3 style="margin-top:16px">Line items</h3><div id="lines"></div><button class="btn sm" data-line>+ Add line</button>
      <label class="f" style="margin-top:12px"><span>Notes</span><textarea name="notes" rows="2"></textarea></label>
      <p class="muted small" id="type-note">${gstNote}</p>`,
    footer: html`<button class="btn primary" data-save>Create draft</button>`,
  });
  $('[name=type]', m.el).onchange = (e) => { $('#type-note', m.el).textContent = e.target.value === 'regular' ? regularNote : gstNote; };
  const lines = $('#lines', m.el);
  const addLine = () => {
    const row = document.createElement('div');
    row.className = 'btns';
    row.style.marginBottom = '8px';
    row.innerHTML = String(html`<input name="desc" placeholder="Description (e.g. Recruitment fee – Dr. X, RMO)" style="flex:3"><input name="amt" type="number" min="0" placeholder="Amount ₹" style="flex:1">`);
    lines.appendChild(row);
  };
  addLine();
  $('[data-line]', m.el).onclick = addLine;
  $('[data-save]', m.el).onclick = async () => {
    const items = $$('.btns', lines).map((r) => ({ description: $('[name=desc]', r).value.trim(), amount: Number($('[name=amt]', r).value) }))
      .filter((i) => i.description && i.amount);
    try {
      const r = await POST('/invoices', { client_id: Number($('[name=client_id]', m.el).value) || null, type: $('[name=type]', m.el).value, issue_date: $('[name=issue_date]', m.el).value, notes: $('[name=notes]', m.el).value || null, items });
      m.close();
      navigate(`#/invoices/${r.id}`);
    } catch (e) {
      const err = $('.err', m.el);
      err.textContent = e.message;
      err.classList.remove('hidden');
    }
  };
}

async function invoicePage(view, { id }) {
  const i = await GET(`/invoices/${id}`);
  const co = i.company;
  const w = can('invoices', 'write');
  const gst = i.type !== 'regular';
  // Derive the rate from the stored amounts so old invoices print correctly after a rate change
  const rate = i.subtotal ? Math.round(((i.cgst + i.sgst + i.igst) / i.subtotal) * 200) / 2 : Number(co.gst_rate || 0);
  const overdue = i.status === 'sent' && i.due_date < todayStr();
  view.innerHTML = String(html`
    <div class="crumbs no-print"><a href="#/invoices">Invoices</a></div>
    <div class="page-head"><h1>${i.number}</h1>${typePill(i.type)} ${pill(overdue ? 'overdue' : i.status)}<div class="spacer"></div>
      <button class="btn" data-print>🖨 Print / Save PDF</button>
      ${w && i.status === 'draft' ? html`<button class="btn primary" data-st="sent">Mark as sent</button>` : ''}
      ${w && i.status === 'sent' ? html`<button class="btn primary" data-paid>Record payment</button>` : ''}
      ${w && ['draft', 'sent'].includes(i.status) ? html`<button class="btn danger" data-st="cancelled">Cancel</button>` : ''}
      ${w && i.status === 'paid' && state.user.role === 'admin' ? html`<button class="btn" data-st="sent">Reopen</button>` : ''}</div>
    <div class="invoice">
      <div class="head"><div><img src="/logo.jpg" alt=""><div style="margin-top:8px"><b>${co.company_name}</b><div class="small" style="white-space:pre-wrap">${co.company_address}</div>
        ${gst && co.company_gstin ? html`<div class="small">GSTIN: <b>${co.company_gstin}</b></div>` : ''}<div class="small">${[co.company_phone, co.company_email].filter(Boolean).join(' · ')}</div></div></div>
        <div class="right"><h1>${gst ? 'TAX INVOICE' : 'INVOICE'}</h1><div>No. <b>${i.number}</b></div><div>Date: ${fdate(i.issue_date)}</div><div>Due: ${fdate(i.due_date)}</div>
        ${i.status === 'paid' ? html`<div class="green" style="font-weight:700;margin-top:6px">PAID ${fdate(i.paid_on)}</div>` : ''}
        ${i.status === 'cancelled' ? html`<div class="red" style="font-weight:700;margin-top:6px">CANCELLED</div>` : ''}</div></div>
      <div class="parties"><div><h3>Bill to</h3><b>${i.client.name}</b><div style="white-space:pre-wrap">${i.client.address || ''}</div>
        <div>${[i.client.city, i.client.state].filter(Boolean).join(', ')}</div>${gst && i.client.gstin ? html`<div>GSTIN: <b>${i.client.gstin}</b></div>` : ''}</div>
        ${gst ? html`<div><h3>Place of supply</h3>${i.client.state || co.company_state || '—'}</div>` : ''}</div>
      <table><thead><tr><th>#</th><th>Description</th>${gst ? html`<th>SAC</th>` : ''}<th class="num">Amount (₹)</th></tr></thead>
        <tbody>${i.items.map((it, n) => html`<tr><td>${n + 1}</td><td>${it.description}</td>${gst ? html`<td>${it.sac}</td>` : ''}<td class="num">${inr2(it.amount).slice(1)}</td></tr>`)}</tbody></table>
      <table class="totals"><tbody>
        ${gst ? html`<tr><td>Taxable value</td><td class="num">${inr2(i.subtotal)}</td></tr>
        ${i.igst ? html`<tr><td>IGST @ ${rate}%</td><td class="num">${inr2(i.igst)}</td></tr>`
          : html`<tr><td>CGST @ ${rate / 2}%</td><td class="num">${inr2(i.cgst)}</td></tr><tr><td>SGST @ ${rate / 2}%</td><td class="num">${inr2(i.sgst)}</td></tr>`}` : ''}
        <tr class="grand"><td>Total</td><td class="num">${inr2(i.total)}</td></tr></tbody></table>
      <div class="words">${amountInWords(i.total)}</div>
      ${co.bank_details ? html`<div style="margin-top:18px"><h3>Bank details</h3><div style="white-space:pre-wrap">${co.bank_details}</div></div>` : ''}
      ${i.notes ? html`<div style="margin-top:14px"><h3>Notes</h3><div style="white-space:pre-wrap">${i.notes}</div></div>` : ''}
      <div style="margin-top:40px;text-align:right">For <b>${co.company_name}</b><br><br><br>Authorised signatory</div>
    </div>`);
  const reload = () => invoicePage(view, { id });
  $('[data-print]', view).onclick = () => window.print();
  $$('[data-st]', view).forEach((b) => { b.onclick = async () => {
    if (b.dataset.st === 'cancelled' && !confirm('Cancel this invoice? This cannot be undone.')) return;
    try { await PATCH(`/invoices/${i.id}`, { status: b.dataset.st }); toast('Invoice updated'); reload(); } catch (e) { fail(e); }
  }; });
  $('[data-paid]', view)?.addEventListener('click', async () => {
    const r = await formModal({
      title: `Record payment – ${i.number}`, submitLabel: 'Mark as paid',
      intro: `Total due: ${inr2(i.total)}`,
      fields: [{ name: 'paid_on', label: 'Payment received on', type: 'date', required: true, full: true }],
      values: { paid_on: todayStr() },
      onSubmit: (d) => PATCH(`/invoices/${i.id}`, { status: 'paid', paid_on: d.paid_on }),
    });
    if (r) { toast('Payment recorded'); reload(); }
  });
}

export const TYPE_LABEL = { gst: 'GST', regular: 'Regular' };
export const typePill = (t) => pill(t === 'regular' ? 'regular' : 'gst', TYPE_LABEL[t] || 'GST');

/** Ask whether to raise a GST or regular invoice. Resolves to { type, issue_date } or undefined. */
export function chooseInvoiceType(title = 'Raise invoice') {
  return formModal({
    title, submitLabel: 'Create draft invoice',
    fields: [
      { name: 'type', label: 'Invoice type', type: 'select', required: true, full: true,
        options: [['gst', 'GST tax invoice (adds CGST/SGST or IGST)'], ['regular', 'Regular invoice (no GST)']] },
      { name: 'issue_date', label: 'Invoice date', type: 'date', required: true, full: true },
    ],
    values: { type: 'gst', issue_date: todayStr() },
    onSubmit: async (d) => d,
  });
}

export default function registerFinance() {
  route('/invoices', invoicesPage);
  route('/invoices/:id', invoicePage);
}
