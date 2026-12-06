import { state, html, $, $$, api, GET, POST, can, route, currentRoute, navigate, formModal, toast, fail, todayStr } from './core.js';
import registerSales from './sales.js';
import registerRecruit from './recruit.js';
import registerFinance from './finance.js';
import registerAdmin from './admin.js';

const root = $('#root');

function loginScreen() {
  document.title = 'Sign in · Oxiv Workspace';
  root.innerHTML = String(html`<div class="login-wrap"><form class="login" novalidate>
    <img src="/logo.jpg" alt="Oxiv HR">
    <p class="sub">Recruitment & Sales Workspace</p>
    <div class="err hidden" style="color:var(--red);background:var(--red-light);padding:8px 12px;border-radius:8px;margin-bottom:12px"></div>
    <label class="f"><span>Email</span><input name="email" type="email" autocomplete="username" required></label>
    <label class="f"><span>Password</span><input name="password" type="password" autocomplete="current-password" required></label>
    <button class="btn primary">Sign in</button></form></div>`);
  const form = $('form', root);
  form.elements.email.focus();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const err = $('.err', form);
    err.classList.add('hidden');
    try {
      await api('POST', '/auth/login', { email: form.elements.email.value, password: form.elements.password.value });
      if (location.hash.startsWith('#/login')) location.hash = '#/';
      boot();
    } catch (ex) {
      err.textContent = ex.message;
      err.classList.remove('hidden');
    }
  };
}

const NAV = [
  { sect: null, items: [
    { href: '#/', label: 'Dashboard', icon: '📊' },
    { href: '#/my-day', label: 'My Day', icon: '✅', badge: 'tasks' },
  ] },
  { sect: 'Sales', items: [
    { href: '#/deals', label: 'Deals & Leads', icon: '💼', perm: 'deals' },
    { href: '#/clients', label: 'Clients', icon: '🏥', perm: 'clients' },
  ] },
  { sect: 'Recruitment', items: [
    { href: '#/jobs', label: 'Job Orders', icon: '📋', perm: 'jobs' },
    { href: '#/candidates', label: 'Candidates', icon: '👩‍⚕️', perm: 'candidates' },
    { href: '#/interviews', label: 'Interviews', icon: '📅', perm: 'pipeline' },
    { href: '#/placements', label: 'Placements', icon: '🎉', perm: 'pipeline' },
  ] },
  { sect: 'Finance', items: [
    { href: '#/invoices', label: 'Invoices', icon: '🧾', perm: 'invoices' },
  ] },
  { sect: 'Insights', items: [
    { href: '#/reports', label: 'Reports', icon: '📈', perm: 'reports' },
    { href: '#/team', label: 'Team Daily Report', icon: '👥', admin: true },
  ] },
  { sect: 'Admin', items: [
    { href: '#/users', label: 'Users', icon: '🔑', admin: true },
    { href: '#/settings', label: 'Settings', icon: '⚙️', admin: true },
    { href: '#/audit', label: 'Audit Log', icon: '🕵️', admin: true },
  ] },
];

function shell() {
  const isAdmin = state.user.role === 'admin';
  const sections = NAV.map((s) => ({ ...s, items: s.items.filter((i) => (i.admin ? isAdmin : !i.perm || can(i.perm))) }))
    .filter((s) => s.items.length);
  root.innerHTML = String(html`<div class="layout">
    <aside class="sidebar">
      <div class="brand"><img src="/logo.jpg" alt="Oxiv HR"><span>Recruitment &amp;<br>Sales Workspace</span></div>
      <nav class="nav">${sections.map((s) => html`${s.sect ? html`<div class="sect">${s.sect}</div>` : ''}${s.items.map((i) =>
        html`<a href="${i.href}" data-nav="${i.href}"><span>${i.icon}</span>${i.label}${i.badge ? html`<span class="badge hidden" data-badge="${i.badge}"></span>` : ''}</a>`)}`)}</nav>
      <div class="userbox"><b>${state.user.name}</b>${state.user.title || state.user.role} · <span style="text-transform:capitalize">${state.user.role}</span>
        <div style="margin-top:8px"><a href="#" data-account>My account</a><a href="#" data-logout>Sign out</a></div>
        <div class="theme-switch" role="group" aria-label="Colour theme">
          <button type="button" data-theme-set="auto" title="Follow this device's setting">Auto</button>
          <button type="button" data-theme-set="light">☀ Light</button>
          <button type="button" data-theme-set="dark">☾ Dark</button></div></div>
    </aside>
    <div>
      <div class="topbar"><button data-menu aria-label="Menu">☰</button><b>Oxiv Workspace</b></div>
      <main class="main" id="view"></main>
    </div></div>`);
  setupThemeSwitch();
  $('[data-logout]').onclick = async (e) => { e.preventDefault(); await POST('/auth/logout'); location.hash = '#/'; location.reload(); };
  $('[data-account]').onclick = (e) => { e.preventDefault(); changePassword(); };
  $('[data-menu]').onclick = () => $('.sidebar').classList.toggle('open');
  $('.nav').addEventListener('click', (e) => { if (e.target.closest('a')) $('.sidebar').classList.remove('open'); });
}

export async function refreshBadges() {
  try {
    const tasks = await GET('/tasks');
    const due = tasks.filter((t) => t.due_at.slice(0, 10) <= todayStr()).length;
    const b = $('[data-badge="tasks"]');
    if (b) { b.textContent = due; b.classList.toggle('hidden', !due); }
  } catch { /* ignore */ }
}

function changePassword() {
  formModal({
    title: 'Change my password',
    intro: 'At least 8 characters, with letters and numbers. You will stay signed in on this device only.',
    fields: [
      { name: 'current_password', label: 'Current password', type: 'password', required: true, full: true },
      { name: 'new_password', label: 'New password', type: 'password', required: true },
      { name: 'confirm', label: 'Confirm new password', type: 'password', required: true },
    ],
    onSubmit: async (d) => {
      if (d.new_password !== d.confirm) throw new Error('New passwords do not match');
      await POST('/auth/password', d);
      toast('Password changed');
    },
  });
}

async function renderRoute() {
  if (!state.user) return;
  const view = $('#view');
  const r = currentRoute();
  $$('[data-nav]').forEach((a) => {
    const href = a.dataset.nav.slice(1);
    const path = r?.path || '/';
    a.classList.toggle('active', href === '/' ? path === '/' : path === href || path.startsWith(href + '/'));
  });
  if (!r) { view.innerHTML = '<div class="card empty">Page not found.</div>'; return; }
  view.innerHTML = '<div class="muted">Loading…</div>';
  try {
    await r.handler(view, r.params, r.query);
    const h1 = $('h1', view);
    document.title = `${h1 ? h1.textContent.trim() + ' · ' : ''}Oxiv Workspace`;
  } catch (e) {
    if (e.status === 403) view.innerHTML = '<div class="card empty">You do not have access to this page.</div>';
    else if (e.status === 404) view.innerHTML = '<div class="card empty">This record was not found.</div>';
    else { view.innerHTML = '<div class="card empty">Could not load this page.</div>'; fail(e); }
  }
  window.scrollTo(0, 0);
}

let routesRegistered = false;
async function boot() {
  try {
    const me = await api('GET', '/auth/me');
    state.user = me.user;
    state.perms = me.permissions;
  } catch {
    state.user = null;
    return loginScreen();
  }
  [state.meta, state.users, state.settings] = await Promise.all([GET('/meta'), GET('/users'), GET('/settings')]);
  if (!routesRegistered) {
    registerAdmin();
    registerSales();
    registerRecruit();
    registerFinance();
    route('/login', () => navigate('#/'));
    routesRegistered = true;
  }
  shell();
  await renderRoute();
  refreshBadges();
}

window.addEventListener('hashchange', renderRoute);
boot();

// ---- Colour theme (Auto / Light / Dark), remembered on this device ----
function currentTheme() {
  try { return localStorage.getItem('oxiv-theme') || 'auto'; } catch { return 'auto'; }
}

function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
  else document.documentElement.removeAttribute('data-theme');
  try { localStorage.setItem('oxiv-theme', theme); } catch { /* storage blocked: applies until reload */ }
  document.querySelectorAll('[data-theme-set]').forEach((b) => {
    b.classList.toggle('on', b.dataset.themeSet === theme);
    b.setAttribute('aria-pressed', String(b.dataset.themeSet === theme));
  });
}

function setupThemeSwitch() {
  document.querySelectorAll('[data-theme-set]').forEach((b) => { b.onclick = () => applyTheme(b.dataset.themeSet); });
  applyTheme(currentTheme());
}
