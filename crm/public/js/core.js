// Shared helpers: safe HTML templating, API client, formatting, modals, forms, router.

export const state = { user: null, perms: null, meta: null, users: [], settings: {} };

// ---------- Safe HTML ----------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s));
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
function render(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}
/** Tagged template that escapes interpolated values unless they are html``/raw() results. */
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += render(v) + strings[i + 1]; });
  return new Raw(out);
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- API ----------
export async function api(method, url, body, extraHeaders = {}) {
  const isBinary = body instanceof Blob || body instanceof ArrayBuffer;
  const res = await fetch('/api' + url, {
    method,
    headers: { 'X-Oxiv-Request': '1', ...(body !== undefined && !isBinary && { 'Content-Type': 'application/json' }), ...extraHeaders },
    body: body === undefined ? undefined : isBinary ? body : JSON.stringify(body),
    credentials: 'same-origin',
  });
  let data = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) data = await res.json();
  if (res.status === 401 && url !== '/auth/login' && url !== '/auth/me') {
    state.user = null;
    location.hash = '#/login';
    location.reload();
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}
export const GET = (u) => api('GET', u);
export const POST = (u, b) => api('POST', u, b ?? {});
export const PATCH = (u, b) => api('PATCH', u, b);
export const PUT = (u, b) => api('PUT', u, b);
export const DEL = (u) => api('DELETE', u);

export const can = (res, act = 'read') => Boolean(state.perms?.[res]?.[act]);

// ---------- Formatting ----------
const inrFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const inr2Fmt = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const inr = (n) => (n == null || n === '' ? '—' : '₹' + inrFmt.format(n));
export const inr2 = (n) => '₹' + inr2Fmt.format(n || 0);
export function lakh(n) {
  if (n == null || n === '') return '—';
  if (n >= 100000) return `₹${(n / 100000).toFixed(n % 100000 ? 2 : 0).replace(/\.?0+$/, '')}L`;
  return inr(n);
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Format "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM[:SS]" (local) or SQLite UTC timestamps. */
export function fdate(s, { time = false, utc = false } = {}) {
  if (!s) return '—';
  let d;
  if (utc) d = new Date(s.replace(' ', 'T') + 'Z');
  else {
    const [datePart, timePart] = s.replace(' ', 'T').split('T');
    const [y, m, dd] = datePart.split('-').map(Number);
    const [hh = 0, mi = 0] = (timePart || '').split(':').map(Number);
    d = new Date(y, m - 1, dd, hh, mi);
  }
  if (isNaN(d)) return s;
  let out = `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  if (time) out += `, ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;
  return out;
}
export const fdt = (s) => fdate(s, { time: true });
export const fts = (s) => fdate(s, { time: true, utc: true }); // server timestamps (UTC)
export function todayStr(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const label = (s) => (s == null ? '—' : String(s).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()));
export const userName = (id) => state.users.find((u) => u.id === id)?.name || '—';

export const STAGE_LABEL = {
  sourced: 'Sourced', screened: 'Screened', submitted: 'Submitted to client', interview: 'Interview', selected: 'Selected',
  offered: 'Offered', joined: 'Joined', rejected: 'Rejected', dropped: 'Dropped',
  new: 'New lead', contacted: 'Contacted', meeting: 'Meeting', proposal: 'Proposal sent', negotiation: 'Negotiation', won: 'Won', lost: 'Lost',
};
const PILL = {
  sourced: '', screened: 'blue', submitted: 'blue', interview: 'amber', selected: 'teal', offered: 'teal', joined: 'green',
  rejected: 'red', dropped: 'red', new: '', contacted: 'blue', meeting: 'blue', proposal: 'amber', negotiation: 'amber', won: 'green', lost: 'red',
  open: 'green', on_hold: 'amber', filled: 'navy', cancelled: 'red', active: 'green', prospect: 'blue', inactive: '', placed: 'navy',
  blacklisted: 'red', draft: '', sent: 'amber', paid: 'green', scheduled: 'blue', completed: 'green', no_show: 'red',
  overdue: 'red', permanent: 'blue', contract: 'teal', urgent: 'red', gst: 'blue', regular: 'teal',
};
export const pill = (s, text) => html`<span class="pill ${PILL[s] ?? ''}">${text ?? STAGE_LABEL[s] ?? label(s)}</span>`;

// ---------- Toasts ----------
export function toast(msg, type = '') {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), type === 'error' ? 6000 : 3500);
}
export const fail = (e) => toast(e.message || String(e), 'error');

// ---------- Modals & forms ----------
export function openModal({ title, body, footer, wide = false, onClose }) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = String(html`<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
    <header><h2>${title}</h2><button class="x" aria-label="Close">×</button></header>
    <div class="body">${body ?? ''}</div>${footer ? html`<footer>${footer}</footer>` : ''}</div>`);
  const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); onClose?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
  $('.x', bg).onclick = close;
  document.addEventListener('keydown', onKey);
  document.body.appendChild(bg);
  return { el: bg, body: $('.body', bg), close };
}

function opt(o) { return Array.isArray(o) ? o : [o, o]; }

export function fieldHtml(f, value) {
  const v = value ?? f.value ?? '';
  const req = f.required ? html`<span class="req">*</span>` : '';
  const common = html`name="${f.name}" ${f.required ? raw('required') : ''} ${f.placeholder ? html`placeholder="${f.placeholder}"` : ''}`;
  let input;
  switch (f.type) {
    case 'select':
      input = html`<select ${common}>${f.required ? '' : html`<option value="">—</option>`}${(f.options || []).map((o) => {
        const [val, lab] = opt(o);
        return html`<option value="${val}" ${String(val) === String(v) ? raw('selected') : ''}>${lab}</option>`;
      })}</select>`;
      break;
    case 'textarea':
      input = html`<textarea ${common} rows="${f.rows || 3}">${v}</textarea>`;
      break;
    case 'checkbox':
      return html`<label class="check ${f.full ? 'full' : ''}"><input type="checkbox" name="${f.name}" ${v ? raw('checked') : ''}> ${f.label}</label>`;
    case 'checks': {
      const sel = (v || []).map(String);
      input = html`<div class="btns">${(f.options || []).map((o) => {
        const [val, lab] = opt(o);
        return html`<label class="check"><input type="checkbox" data-group="${f.name}" value="${val}" ${sel.includes(String(val)) ? raw('checked') : ''}> ${lab}</label>`;
      })}</div>`;
      break;
    }
    case 'file':
      input = html`<input type="file" name="${f.name}" accept="${f.accept || ''}">`;
      break;
    default:
      input = html`<input type="${f.type || 'text'}" ${common} value="${v}" ${f.step ? html`step="${f.step}"` : ''} ${f.min != null ? html`min="${f.min}"` : ''}>`;
  }
  return html`<label class="f ${f.full ? 'full' : ''}"><span>${f.label}${req}</span>${input}</label>`;
}

export function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    if (f.type === 'file') continue;
    if (f.type === 'checks') {
      out[f.name] = $$(`input[data-group="${f.name}"]:checked`, form).map((i) => (isNaN(i.value) ? i.value : Number(i.value)));
      continue;
    }
    const el = form.elements[f.name];
    if (!el) continue;
    if (f.type === 'checkbox') { out[f.name] = el.checked; continue; }
    const val = el.value.trim();
    if (val === '') out[f.name] = null;
    else if (f.type === 'number' || f.numeric) out[f.name] = Number(val);
    else out[f.name] = val;
  }
  return out;
}

/**
 * Show a form in a modal. onSubmit(data, form) may return a promise; throw to show an error.
 * Returns a promise resolving to onSubmit's result, or undefined if cancelled.
 */
export function formModal({ title, fields, values = {}, submitLabel = 'Save', wide, intro, onSubmit }) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal({
      title, wide,
      body: html`<form novalidate>${intro ? html`<p class="muted">${intro}</p>` : ''}<div class="err hidden"></div>
        <div class="form-grid">${fields.map((f) => fieldHtml(f, values[f.name]))}</div>
        <button type="submit" class="hidden"></button></form>`,
      footer: html`<button class="btn" data-cancel>Cancel</button><button class="btn primary" data-save>${submitLabel}</button>`,
      onClose: () => { if (!done) resolve(undefined); },
    });
    const form = $('form', m.el);
    const err = $('.err', m.el);
    const save = $('[data-save]', m.el);
    $('[data-cancel]', m.el).onclick = () => m.close();
    const submit = async (e) => {
      e?.preventDefault();
      for (const f of fields) {
        const el = form.elements[f.name];
        if (f.required && el && !el.value.trim()) {
          err.textContent = `${f.label} is required`;
          err.classList.remove('hidden');
          el.focus();
          return;
        }
      }
      save.disabled = true;
      try {
        const result = await onSubmit(readForm(form, fields), form);
        done = true;
        m.close();
        resolve(result);
      } catch (ex) {
        err.textContent = ex.message;
        err.classList.remove('hidden');
        save.disabled = false;
      }
    };
    form.addEventListener('submit', submit);
    save.onclick = submit;
    form.querySelector('input, select, textarea')?.focus();
  });
}

/** Strip unchanged values so PATCH sends only edits. */
export function diff(before, after) {
  const out = {};
  for (const [k, v] of Object.entries(after)) {
    const b = before[k] ?? null;
    if (Array.isArray(v) || String(b ?? '') !== String(v ?? '')) out[k] = v;
  }
  return out;
}

// ---------- Activity timeline ----------
const KIND_ICON = { note: '📝', call: '📞', meeting: '🤝', email: '✉️', whatsapp: '💬', task: '⏰' };
export async function timeline(container, entityType, entityId) {
  const draw = async () => {
    const items = await GET(`/activities?entity_type=${entityType}&entity_id=${entityId}`);
    container.innerHTML = String(html`
      <form class="tl-form" style="display:grid;gap:8px;margin-bottom:10px">
        <div class="btns">
          <select name="kind" style="width:auto">${(state.meta.activityKinds).map((k) => html`<option value="${k}">${KIND_ICON[k]} ${label(k)}</option>`)}</select>
          <input type="datetime-local" name="due_at" title="Follow-up date (optional)" style="width:auto">
        </div>
        <textarea name="body" rows="2" placeholder="Log a call, note, or follow-up…" required></textarea>
        <div><button class="btn sm primary">Add</button> <span class="muted small">Add a date to make it a follow-up reminder.</span></div>
      </form>
      <ul class="timeline">${items.length ? items.map((a) => html`<li data-id="${a.id}">
        <div class="meta">${KIND_ICON[a.kind]} <b>${label(a.kind)}</b> · ${a.user_name || 'Website'} · ${fts(a.created_at)}
          ${a.due_at ? html` · ${a.done ? html`<span class="green">✓ done</span>` : html`<span class="${a.due_at < todayStr() ? 'red' : 'amber'}">due ${fdt(a.due_at)}</span>`}` : ''}
          ${a.due_at && !a.done && (a.user_id === state.user.id || state.user.role === 'admin') ? html` <a href="#" data-done="${a.id}">mark done</a>` : ''}</div>
        <div class="body">${a.body}</div></li>`) : html`<li class="muted">No activity yet.</li>`}</ul>`);
    const form = $('.tl-form', container);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const body = form.elements.body.value.trim();
      if (!body) return;
      try {
        await POST('/activities', { entity_type: entityType, entity_id: entityId, kind: form.elements.kind.value, body, due_at: form.elements.due_at.value || null });
        draw();
      } catch (ex) { fail(ex); }
    };
    $$('[data-done]', container).forEach((a) => { a.onclick = async (e) => { e.preventDefault(); await PATCH(`/activities/${a.dataset.done}`, { done: true }).catch(fail); draw(); }; });
  };
  await draw();
}

// ---------- Router ----------
const routes = [];
export function route(pattern, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ re, keys, handler });
}
export function navigate(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}
export function currentRoute() {
  const [p, qs] = (location.hash.slice(1) || '/').split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  for (const r of routes) {
    const m = p.match(r.re);
    if (m) {
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { handler: r.handler, params, query, path: p };
    }
  }
  return null;
}
export function setQuery(obj) {
  const [p] = location.hash.slice(1).split('?');
  const q = new URLSearchParams(Object.entries(obj).filter(([, v]) => v !== '' && v != null));
  history.replaceState(null, '', '#' + p + (q.toString() ? '?' + q : ''));
}

/** Number to Indian-English words for invoices. */
export function amountInWords(num) {
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
    'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n) => (n < 20 ? a[n] : b[Math.floor(n / 10)] + (n % 10 ? ' ' + a[n % 10] : ''));
  const three = (n) => (n >= 100 ? a[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + two(n % 100) : '') : two(n));
  const words = (n) => {
    if (n === 0) return 'Zero';
    const parts = [];
    const crore = Math.floor(n / 1e7); n %= 1e7;
    const lakhs = Math.floor(n / 1e5); n %= 1e5;
    const thousand = Math.floor(n / 1e3); n %= 1e3;
    if (crore) parts.push(words(crore) + ' Crore');
    if (lakhs) parts.push(two(lakhs) + ' Lakh');
    if (thousand) parts.push(two(thousand) + ' Thousand');
    if (n) parts.push(three(n));
    return parts.join(' ');
  };
  const rupees = Math.floor(num);
  const paise = Math.round((num - rupees) * 100);
  return `Rupees ${words(rupees)}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}
