/* ==========================================================================
   Oxiv HR Staff Portal (admin + recruiter)
   All logins are checked by the Google Apps Script backend
   (google-apps-script.js). This file holds no passwords or keys.
   ========================================================================== */

const API_URL = (window.OXIV_CONFIG || {}).API_URL || '';
const SESSION_KEY = 'oxiv_portal_session';
const STAGES = ['New', 'Screened', 'Shortlisted', 'Interview Scheduled', 'Selected', 'Joined', 'Rejected'];

let SESSION = null; // { token, user }
let DATA = { candidates: [], employers: [], contacts: [], employees: [], worklogs: [], interviews: [] };

document.addEventListener('DOMContentLoaded', () => {
    initLogin();
    initSidebarMenu();
    initFilters();
    initEmployeeAccountManager();
    initRecruiterWorkspaceForms();
    initCsvImport();
    restoreSession();
});

/* ------------------------------------------------------------ helpers -- */

function esc(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function digits(value) {
    return String(value || '').replace(/\D/g, '').slice(-10);
}

function safeUrl(url) {
    return /^https:\/\//i.test(String(url || '')) ? String(url) : '';
}

function waLink(phone, text) {
    const d = digits(phone);
    return d.length === 10 ? `https://wa.me/91${d}?text=${encodeURIComponent(text)}` : '';
}

async function api(action, body = {}) {
    if (!API_URL) throw new Error('API_URL is missing in config.js');
    const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, token: SESSION && SESSION.token, ...body })
    });
    let data;
    try {
        data = await res.json();
    } catch (err) {
        throw new Error('Unexpected response from the Google Apps Script backend.');
    }
    if (data.code === 'auth') {
        logout('Your session expired. Please log in again.');
        throw new Error(data.message);
    }
    if (data.status !== 'success') throw new Error(data.message || 'Request failed');
    return data;
}

async function busy(button, fn) {
    const label = button ? button.textContent : '';
    if (button) { button.disabled = true; button.textContent = 'Please wait…'; }
    try {
        return await fn();
    } catch (err) {
        showAdminToast(err.message, true);
    } finally {
        if (button) { button.disabled = false; button.textContent = label; }
    }
}

/* -------------------------------------------------------------- login -- */

function initLogin() {
    document.querySelectorAll('[data-login-role]').forEach(btn => {
        btn.addEventListener('click', () => switchLoginRole(btn.dataset.loginRole));
    });

    document.getElementById('adminAuthSection').addEventListener('submit', e => {
        e.preventDefault();
        login({ role: 'admin', key: document.getElementById('adminPinInput').value }, e.submitter);
    });

    document.getElementById('employeeAuthSection').addEventListener('submit', e => {
        e.preventDefault();
        login({
            role: 'employee',
            empId: document.getElementById('empIdInput').value.trim(),
            password: document.getElementById('empPasswordInput').value
        }, e.submitter);
    });

    document.getElementById('logoutBtn').addEventListener('click', () => logout());
}

function switchLoginRole(role) {
    const isAdmin = role === 'admin';
    document.getElementById('tabLoginAdmin').classList.toggle('active', isAdmin);
    document.getElementById('tabLoginEmployee').classList.toggle('active', !isAdmin);
    document.getElementById('adminAuthSection').classList.toggle('hidden', !isAdmin);
    document.getElementById('employeeAuthSection').classList.toggle('hidden', isAdmin);
    setAuthMessage('');
}

function setAuthMessage(msg) {
    const node = document.getElementById('authMessage');
    if (node) node.textContent = msg;
}

async function checkBackendVersion() {
    // An old backend returns all private data on GET and has no "version".
    // Refuse to send credentials to it.
    const res = await fetch(API_URL);
    const info = await res.json().catch(() => ({}));
    if (!(info && info.service === 'oxiv-hr' && info.version >= 2)) {
        throw new Error('The Google Apps Script backend is outdated. Paste google-apps-script.js into Apps Script and deploy a new version first.');
    }
}

async function login(credentials, button) {
    setAuthMessage('');
    await busy(button, async () => {
        try {
            await checkBackendVersion();
            const res = await api('login', credentials);
            if (res.auth !== 'ok' || !res.token) throw new Error('Login failed.');
            SESSION = { token: res.token, user: res.user };
            sessionStorage.setItem(SESSION_KEY, JSON.stringify(SESSION));
            document.getElementById('adminPinInput').value = '';
            document.getElementById('empPasswordInput').value = '';
            enterPortal();
            showAdminToast(`Welcome, ${res.user.name}!`);
        } catch (err) {
            setAuthMessage(err.message);
            throw err;
        }
    });
}

function restoreSession() {
    try {
        SESSION = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
    } catch (err) {
        SESSION = null;
    }
    if (SESSION && SESSION.token) {
        enterPortal();
    } else {
        showLogin();
    }
}

function showLogin() {
    document.getElementById('authOverlay').style.display = 'flex';
    document.getElementById('adminWrapper').classList.add('hidden');
}

function logout(message) {
    SESSION = null;
    DATA = { candidates: [], employers: [], contacts: [], employees: [], worklogs: [], interviews: [] };
    sessionStorage.removeItem(SESSION_KEY);
    showLogin();
    setAuthMessage(message || '');
}

function enterPortal() {
    document.getElementById('authOverlay').style.display = 'none';
    document.getElementById('adminWrapper').classList.remove('hidden');
    applyRoleViews();
    loadData();
}

function isAdmin() {
    return SESSION && SESSION.user && SESSION.user.role === 'admin';
}

function applyRoleViews() {
    const user = SESSION.user;
    document.getElementById('loggedUserName').textContent = user.name;
    document.getElementById('loggedUserRole').textContent = user.designation || '';
    document.getElementById('userRoleBadge').textContent = isAdmin() ? '👑 HR Admin Portal' : '🎧 Recruiter Workspace';
    document.getElementById('adminSidebarMenu').classList.toggle('hidden', !isAdmin());
    document.getElementById('employeeSidebarMenu').classList.toggle('hidden', isAdmin());
    document.body.classList.toggle('role-employee', !isAdmin());
    switchTab(isAdmin() ? 'overview' : 'recruiter-workspace');
}

/* --------------------------------------------------------------- data -- */

async function loadData(button) {
    await busy(button, async () => {
        const res = await api('data');
        DATA = {
            candidates: res.candidates || [],
            employers: res.employers || [],
            contacts: res.contacts || [],
            employees: res.employees || [],
            worklogs: res.worklogs || [],
            interviews: res.interviews || []
        };
        renderAllData();
        if (button) showAdminToast('Data refreshed from Google Sheet.');
    });
}

function renderAllData() {
    const { candidates, employers, contacts, employees, worklogs, interviews } = DATA;

    setText('candidateCountBadge', candidates.length);
    setText('employerCountBadge', employers.length);
    setText('contactCountBadge', contacts.length);
    setText('kpiTotalCandidates', candidates.length);
    setText('kpiActiveRecruitersCount', employees.length);
    setText('kpiTomorrowShortlistCount', interviews.length);
    setText('kpiTotalCallsToday', worklogs.reduce((sum, l) => sum + Number(l.callsMade || 0), 0));

    fillSpecialtyFilter(candidates);
    renderOverviewActivity(candidates, employers);
    applyCandidateFilter();
    applyEmployerFilter();
    renderContactTable(contacts);
    renderEmployeeAccountsTable(employees);
    renderRecruiterAuditTable(employees, worklogs, interviews);
    renderTomorrowInterviewsTable(interviews);
}

function setText(id, value) {
    const node = document.getElementById(id);
    if (node) node.textContent = value;
}

function fillSpecialtyFilter(candidates) {
    const select = document.getElementById('candidateSpecialtyFilter');
    if (!select) return;
    const current = select.value;
    const specialties = [...new Set(candidates.map(c => String(c.specialty || '').trim()).filter(Boolean))].sort();
    select.innerHTML = '<option value="all">All Specialties</option>' +
        specialties.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
    if ([...select.options].some(o => o.value === current)) select.value = current;
}

/* ---------------------------------------------------------- rendering -- */

function emptyRow(cols, text) {
    return `<tr><td colspan="${cols}" class="empty-cell">${esc(text)}</td></tr>`;
}

function renderOverviewActivity(candidates, employers) {
    const candList = document.getElementById('recentCandidatesList');
    const empList = document.getElementById('recentEmployersList');

    if (candList) {
        candList.innerHTML = candidates.length ? candidates.slice(0, 5).map(c => `
            <div class="activity-item">
                <div>
                    <strong>${esc(c.name)}</strong>
                    <div class="muted-small">${esc(c.specialty)} • ${esc(c.location)}</div>
                </div>
                <span class="tag-verified">${esc(c.stage || 'New')}</span>
            </div>`).join('')
            : '<div class="empty-cell">No candidate submissions yet.</div>';
    }

    if (empList) {
        empList.innerHTML = employers.length ? employers.slice(0, 5).map(e => `
            <div class="activity-item">
                <div>
                    <strong>${esc(e.hospitalName)}</strong>
                    <div class="muted-small">${esc(e.roleRequired)} (${esc(e.count)} positions)</div>
                </div>
                <span class="${String(e.placementType).includes('Payroll') ? 'tag-payroll' : 'tag-verified'}">${esc(e.placementType)}</span>
            </div>`).join('')
            : '<div class="empty-cell">No employer requests yet.</div>';
    }
}

function renderCandidateTable(candidates) {
    const tbody = document.getElementById('candidateTableBody');
    if (!tbody) return;
    if (!candidates.length) {
        tbody.innerHTML = emptyRow(9, 'No candidates found.');
        return;
    }
    tbody.innerHTML = candidates.map(c => {
        const resume = safeUrl(c.resumeUrl);
        const wa = waLink(c.phone, `Hi ${c.name}, this is Oxiv HR Services regarding your placement.`);
        const stage = STAGES.includes(c.stage) ? c.stage : 'New';
        return `
        <tr>
            <td>${esc(c.timestamp)}</td>
            <td><strong>${esc(c.name)}</strong>${c.source ? `<div class="muted-small">${esc(c.source)}</div>` : ''}</td>
            <td>
                <div>📞 <a href="tel:${esc(digits(c.phone))}">${esc(c.phone)}</a></div>
                <div class="muted-small">${esc(c.email)}</div>
            </td>
            <td><span class="tag-verified">${esc(c.specialty)}</span></td>
            <td>${esc(c.experience)} yrs${c.location ? ' • ' + esc(c.location) : ''}</td>
            <td><code>${esc(c.councilReg)}</code></td>
            <td>${resume ? `<a href="${esc(resume)}" target="_blank" rel="noopener">📄 View</a>` : '—'}</td>
            <td>
                <select class="stage-select" data-row="${esc(c._row)}" aria-label="Pipeline stage for ${esc(c.name)}">
                    ${STAGES.map(s => `<option value="${s}" ${s === stage ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
            </td>
            <td>${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn-wa">💬 WhatsApp</a>` : ''}</td>
        </tr>`;
    }).join('');
}

function renderEmployerTable(employers) {
    const tbody = document.getElementById('employerTableBody');
    if (!tbody) return;
    if (!employers.length) {
        tbody.innerHTML = emptyRow(9, 'No employer requests recorded yet.');
        return;
    }
    tbody.innerHTML = employers.map(e => {
        const wa = waLink(e.phone, `Hi ${e.contactPerson}, this is Oxiv HR regarding your ${e.roleRequired} requirement.`);
        return `
        <tr>
            <td>${esc(e.timestamp)}</td>
            <td><span class="${String(e.placementType).includes('Payroll') ? 'tag-payroll' : 'tag-verified'}">${esc(e.placementType)}</span></td>
            <td><strong>${esc(e.hospitalName)}</strong></td>
            <td>${esc(e.contactPerson)}${e.email ? `<div class="muted-small">${esc(e.email)}</div>` : ''}</td>
            <td>📞 <a href="tel:${esc(digits(e.phone))}">${esc(e.phone)}</a></td>
            <td><strong>${esc(e.roleRequired)}</strong></td>
            <td><span class="badge-count count-cyan">${esc(e.count)}</span></td>
            <td class="notes-cell">${esc(e.notes)}</td>
            <td>${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn-wa">💬 Chat</a>` : ''}</td>
        </tr>`;
    }).join('');
}

function renderContactTable(contacts) {
    const tbody = document.getElementById('contactTableBody');
    if (!tbody) return;
    if (!contacts.length) {
        tbody.innerHTML = emptyRow(5, 'No contact messages yet.');
        return;
    }
    tbody.innerHTML = contacts.map(c => {
        const wa = waLink(c.phone, `Hi ${c.name}, this is Oxiv HR Services replying to your message.`);
        return `
        <tr>
            <td>${esc(c.timestamp)}</td>
            <td><strong>${esc(c.name)}</strong></td>
            <td>
                <div>📞 <a href="tel:${esc(digits(c.phone))}">${esc(c.phone)}</a></div>
                <div class="muted-small">${esc(c.email)}</div>
            </td>
            <td class="notes-cell">${esc(c.message)}</td>
            <td>${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn-wa">💬 Reply</a>` : ''}</td>
        </tr>`;
    }).join('');
}

function renderEmployeeAccountsTable(employees) {
    const tbody = document.getElementById('employeeTableBody');
    if (!tbody) return;
    if (!employees.length) {
        tbody.innerHTML = emptyRow(6, 'No recruiter accounts yet. Click "Add New Employee Account".');
        return;
    }
    tbody.innerHTML = employees.map(emp => `
        <tr>
            <td><code>${esc(emp.empId)}</code></td>
            <td><strong>${esc(emp.name)}</strong></td>
            <td>${esc(emp.role)}</td>
            <td>📞 ${esc(emp.phone)}</td>
            <td><span class="tag-verified">${esc(emp.status)}</span></td>
            <td><button type="button" class="btn btn-outline btn-sm btn-danger" data-delete-employee="${esc(emp.empId)}">Delete</button></td>
        </tr>`).join('');
}

function renderRecruiterAuditTable(employees, worklogs, interviews) {
    const tbody = document.getElementById('recruiterAuditTableBody');
    if (!tbody) return;
    if (!employees.length) {
        tbody.innerHTML = emptyRow(6, 'No recruiter accounts yet.');
        return;
    }
    tbody.innerHTML = employees.map(emp => {
        const work = worklogs.find(l => String(l.empId) === String(emp.empId)) ||
            { callsMade: 0, callsConnected: 0, notes: 'No log submitted today yet', updatedAt: 'Inactive' };
        const shortlisted = interviews.filter(s => String(s.shortlistedBy || '').includes(`(${emp.empId})`)).length;
        return `
        <tr>
            <td><strong>${esc(emp.name)}</strong><br><span class="muted-small">${esc(emp.empId)} • ${esc(emp.role)}</span></td>
            <td><strong class="calls-value">${esc(work.callsMade)}</strong> calls</td>
            <td><strong>${esc(work.callsConnected)}</strong> spoke</td>
            <td><span class="badge-count count-cyan">${shortlisted} candidates</span></td>
            <td class="notes-cell">${esc(work.notes)}</td>
            <td><span class="tag-verified">${esc(work.updatedAt)}</span></td>
        </tr>`;
    }).join('');
}

function renderTomorrowInterviewsTable(interviews) {
    const tbody = document.getElementById('tomorrowInterviewsTableBody');
    if (!tbody) return;
    if (!interviews.length) {
        tbody.innerHTML = emptyRow(7, 'No candidates shortlisted for interviews yet.');
        return;
    }
    tbody.innerHTML = interviews.map(item => {
        const wa = waLink(item.candPhone, `Hi ${item.candName}, your interview at ${item.clinic} is scheduled for ${item.time}.`);
        return `
        <tr>
            <td><strong>${esc(item.candName)}</strong></td>
            <td>📞 <a href="tel:${esc(digits(item.candPhone))}">${esc(item.candPhone)}</a></td>
            <td><span class="tag-verified">${esc(item.role)}</span></td>
            <td><strong>${esc(item.clinic)}</strong></td>
            <td>⏰ ${esc(item.time)}</td>
            <td>${esc(item.shortlistedBy)}</td>
            <td class="action-cell">
                ${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn-wa">💬 Send Venue</a>` : ''}
                <button type="button" class="btn btn-outline btn-sm btn-danger" data-delete-interview="${esc(item.id)}">Remove</button>
            </td>
        </tr>`;
    }).join('');
}

/* -------------------------------------------------------- navigation -- */

function initSidebarMenu() {
    document.querySelectorAll('.menu-item').forEach(item => {
        item.addEventListener('click', e => {
            e.preventDefault();
            switchTab(item.dataset.tab);
        });
    });
    document.getElementById('syncSheetBtn')?.addEventListener('click', e => loadData(e.currentTarget));
}

function switchTab(targetTab) {
    document.querySelectorAll('.menu-item').forEach(m => m.classList.toggle('active', m.dataset.tab === targetTab));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === `tab-${targetTab}`));
    const titles = {
        'overview': 'Dashboard Overview',
        'candidates': 'Candidate Submissions',
        'employers': 'Employer Staffing Requests',
        'contacts': 'Contact Messages',
        'employees': 'Recruiter Team Accounts',
        'recruiter-audit': "Today's Recruiter Work Audit",
        'recruiter-workspace': 'My Daily Recruiter Workspace',
        'tomorrow-interviews': 'Scheduled Interviews',
        'export': 'Import & Export'
    };
    setText('pageTitle', titles[targetTab] || 'Staff Portal');
}

/* ------------------------------------------------------------ filters -- */

function applyCandidateFilter() {
    const query = (document.getElementById('candidateSearchInput')?.value || '').toLowerCase();
    const specialty = document.getElementById('candidateSpecialtyFilter')?.value || 'all';
    renderCandidateTable(DATA.candidates.filter(c => {
        const hay = `${c.name} ${c.phone} ${c.location} ${c.specialty}`.toLowerCase();
        return (!query || hay.includes(query)) && (specialty === 'all' || String(c.specialty).trim() === specialty);
    }));
}

function applyEmployerFilter() {
    const query = (document.getElementById('employerSearchInput')?.value || '').toLowerCase();
    const model = document.getElementById('employerModelFilter')?.value || 'all';
    renderEmployerTable(DATA.employers.filter(e => {
        const hay = `${e.hospitalName} ${e.contactPerson} ${e.phone} ${e.roleRequired}`.toLowerCase();
        return (!query || hay.includes(query)) && (model === 'all' || e.placementType === model);
    }));
}

function initFilters() {
    document.getElementById('candidateSearchInput')?.addEventListener('input', applyCandidateFilter);
    document.getElementById('candidateSpecialtyFilter')?.addEventListener('change', applyCandidateFilter);
    document.getElementById('employerSearchInput')?.addEventListener('input', applyEmployerFilter);
    document.getElementById('employerModelFilter')?.addEventListener('change', applyEmployerFilter);

    document.getElementById('exportCandidatesCsvBtn')?.addEventListener('click', () => exportToCSV(DATA.candidates, 'Oxiv_Candidates.csv'));
    document.getElementById('exportEmployersCsvBtn')?.addEventListener('click', () => exportToCSV(DATA.employers, 'Oxiv_Employer_Requests.csv'));
    document.getElementById('downloadAllCsvBtn')?.addEventListener('click', () => {
        exportToCSV(DATA.candidates, 'Oxiv_Candidates.csv');
        exportToCSV(DATA.employers, 'Oxiv_Employer_Requests.csv');
    });

    // Pipeline stage changes are saved to the sheet.
    document.addEventListener('change', async e => {
        const select = e.target.closest('.stage-select');
        if (!select) return;
        select.disabled = true;
        try {
            await api('updateStage', { row: Number(select.dataset.row), stage: select.value });
            const cand = DATA.candidates.find(c => String(c._row) === select.dataset.row);
            if (cand) cand.stage = select.value;
            showAdminToast(`Stage updated to "${select.value}"`);
        } catch (err) {
            showAdminToast(err.message, true);
        } finally {
            select.disabled = false;
        }
    });

    document.addEventListener('click', async e => {
        const delEmp = e.target.closest('[data-delete-employee]');
        if (delEmp) {
            const empId = delEmp.dataset.deleteEmployee;
            if (!confirm(`Delete recruiter account ${empId}? They will lose access immediately.`)) return;
            await busy(delEmp, async () => {
                await api('deleteEmployee', { empId });
                showAdminToast(`Account ${empId} deleted.`);
                await loadData();
            });
            return;
        }
        const delInt = e.target.closest('[data-delete-interview]');
        if (delInt) {
            if (!confirm('Remove this interview from the list?')) return;
            await busy(delInt, async () => {
                await api('deleteInterview', { id: delInt.dataset.deleteInterview });
                showAdminToast('Interview removed.');
                await loadData();
            });
        }
    });
}

/* ------------------------------------------------- employee accounts -- */

function initEmployeeAccountManager() {
    const modal = document.getElementById('addEmployeeModal');
    const form = document.getElementById('createEmployeeForm');

    document.getElementById('openAddEmployeeModalBtn')?.addEventListener('click', () => modal.classList.remove('hidden'));
    document.getElementById('closeAddEmployeeModal')?.addEventListener('click', () => modal.classList.add('hidden'));
    modal?.addEventListener('click', e => { if (e.target === modal) modal.classList.add('hidden'); });

    form?.addEventListener('submit', async e => {
        e.preventDefault();
        const payload = {
            empId: document.getElementById('newEmpId').value.trim().toUpperCase(),
            name: document.getElementById('newEmpName').value.trim(),
            role: document.getElementById('newEmpRole').value.trim(),
            phone: document.getElementById('newEmpPhone').value.trim(),
            password: document.getElementById('newEmpPassword').value
        };
        await busy(e.submitter, async () => {
            await api('addEmployee', payload);
            showAdminToast(`Created recruiter account for ${payload.name} (${payload.empId})`);
            form.reset();
            modal.classList.add('hidden');
            await loadData();
        });
    });
}

/* -------------------------------------------------- recruiter forms -- */

function initRecruiterWorkspaceForms() {
    const callForm = document.getElementById('dailyCallLogForm');
    callForm?.addEventListener('submit', async e => {
        e.preventDefault();
        await busy(e.submitter, async () => {
            await api('logCalls', {
                callsMade: document.getElementById('logCallsMade').value,
                callsConnected: document.getElementById('logCallsConnected').value,
                notes: document.getElementById('logShiftNotes').value.trim()
            });
            showAdminToast("Today's call log saved.");
            await loadData();
        });
    });

    const shortlistForm = document.getElementById('addTomorrowShortlistForm');
    shortlistForm?.addEventListener('submit', async e => {
        e.preventDefault();
        const payload = {
            candName: document.getElementById('shortCandName').value.trim(),
            candPhone: document.getElementById('shortCandPhone').value.trim(),
            role: document.getElementById('shortCandRole').value.trim(),
            clinic: document.getElementById('shortTargetClinic').value.trim(),
            time: document.getElementById('shortInterviewTime').value.trim()
        };
        await busy(e.submitter, async () => {
            await api('addInterview', payload);
            showAdminToast(`Shortlisted ${payload.candName} for an interview at ${payload.clinic}.`);
            shortlistForm.reset();
            await loadData();
        });
    });
}

/* ------------------------------------------------------ CSV import/export -- */

function initCsvImport() {
    const input = document.getElementById('csvFileInput');
    input?.addEventListener('change', () => {
        const file = input.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => importCsv(String(reader.result));
        reader.readAsText(file);
        input.value = '';
    });
}

function parseCsv(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
            else if (ch === '"') quoted = false;
            else field += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(field); rows.push(row); row = []; field = '';
        } else field += ch;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(c => c.trim()));
}

async function importCsv(text) {
    const rows = parseCsv(text);
    if (rows.length < 2) {
        showAdminToast('The CSV file is empty or invalid.', true);
        return;
    }
    const fields = ['timestamp', 'name', 'phone', 'email', 'specialty', 'experience', 'location', 'councilReg', 'bio'];
    const records = rows.slice(1).map(cols => {
        const rec = {};
        fields.forEach((f, i) => { rec[f] = (cols[i] || '').trim(); });
        return rec;
    }).filter(r => r.name);
    await busy(null, async () => {
        const res = await api('importCandidates', { rows: records });
        showAdminToast(`Imported ${res.imported} candidates into the Google Sheet.`);
        await loadData();
    });
}

function exportToCSV(rows, filename) {
    if (!rows || !rows.length) {
        showAdminToast('No data available to export.', true);
        return;
    }
    const headers = [...new Set(rows.flatMap(r => Object.keys(r)))].filter(h => h !== '_row');
    const cell = v => {
        let s = String(v == null ? '' : v);
        if (/^[=+\-@]/.test(s)) s = "'" + s; // keep Excel from running formulas
        return `"${s.replace(/"/g, '""')}"`;
    };
    const csv = [headers.join(','), ...rows.map(r => headers.map(h => cell(r[h])).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ------------------------------------------------------------- toast -- */

function showAdminToast(msg, isError) {
    const container = document.getElementById('adminToastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = isError ? 'toast toast-error' : 'toast';
    toast.setAttribute('role', isError ? 'alert' : 'status');
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), isError ? 6000 : 3000);
}
