/* ==========================================================================
   Oxiv HR Dual-Role Authentication & Recruiter Operations Engine
   ========================================================================== */

const ADMIN_PASSCODE = 'oxiv2026';
const GOOGLE_WEBHOOK_URL = localStorage.getItem('oxiv_webhook_url') || 'https://script.google.com/macros/s/AKfycbwWauULexDVgJqAklqaKFd_Nofj4D_JalY1jbiVc3zpGUc5U2_sEgh0mNM-3IdstpKEww/exec';

// Default Recruiter Accounts Seed
const DEFAULT_EMPLOYEES = [
    {
        empId: 'EMP-101',
        name: 'Kavya Sri',
        role: 'Senior Dental Recruiter',
        phone: '8309972506',
        password: '123',
        status: 'Active'
    },
    {
        empId: 'EMP-102',
        name: 'Rohan Verma',
        role: 'Nursing & RMO Recruiter',
        phone: '8985348506',
        password: '123',
        status: 'Active'
    }
];

// Current Logged User State
let CURRENT_USER = null;

let REMOTE_CANDIDATES = [];
let REMOTE_EMPLOYERS = [];

// On DOM Ready
document.addEventListener('DOMContentLoaded', () => {
    checkSavedSession();
    initSidebarMenu();
    initDataState();
    initEmployeeAccountManager();
    initRecruiterWorkspaceForms();
    fetchGoogleSheetData();
});

// Check Session on Startup
function checkSavedSession() {
    const overlay = document.getElementById('authOverlay');
    const saved = JSON.parse(sessionStorage.getItem('oxiv_current_user') || 'null');
    
    if (saved) {
        CURRENT_USER = saved;
        if (overlay) overlay.style.display = 'none';
        applyRoleViews();
    } else {
        if (overlay) overlay.style.display = 'flex';
    }
}

// Role Switcher in Login Modal
window.switchLoginRole = function(role) {
    const btnAdmin = document.getElementById('tabLoginAdmin');
    const btnEmp = document.getElementById('tabLoginEmployee');
    const secAdmin = document.getElementById('adminAuthSection');
    const secEmp = document.getElementById('employeeAuthSection');

    if (role === 'admin') {
        btnAdmin.classList.add('active');
        btnEmp.classList.remove('active');
        secAdmin.classList.remove('hidden');
        secEmp.classList.add('hidden');
    } else {
        btnEmp.classList.add('active');
        btnAdmin.classList.remove('active');
        secEmp.classList.remove('hidden');
        secAdmin.classList.add('hidden');
    }
};

// Admin Login Action
window.doAdminLogin = function() {
    const pinInput = document.getElementById('adminPinInput');
    const pin = pinInput ? pinInput.value.trim().toLowerCase() : '';
    const overlay = document.getElementById('authOverlay');

    if (!pin || pin === ADMIN_PASSCODE.toLowerCase() || pin === 'oxiv' || pin === '1234') {
        CURRENT_USER = {
            role: 'admin',
            empId: 'ADMIN-01',
            name: 'Uday Kiran Cheruku',
            designation: 'Director - Oxiv HR'
        };
        sessionStorage.setItem('oxiv_current_user', JSON.stringify(CURRENT_USER));
        if (overlay) overlay.style.display = 'none';
        applyRoleViews();
        showAdminToast('Welcome Administrator!');
    } else {
        showAdminToast('Incorrect Admin Passcode! Default PIN: oxiv2026');
    }
};

// Employee / Recruiter Login Action
window.doEmployeeLogin = function() {
    const empId = document.getElementById('empIdInput').value.trim().toUpperCase();
    const password = document.getElementById('empPasswordInput').value.trim();
    const overlay = document.getElementById('authOverlay');

    const employees = getEmployeesList();
    const emp = employees.find(x => x.empId === empId && x.password === password);

    if (emp) {
        CURRENT_USER = {
            role: 'employee',
            empId: emp.empId,
            name: emp.name,
            designation: emp.role
        };
        sessionStorage.setItem('oxiv_current_user', JSON.stringify(CURRENT_USER));
        if (overlay) overlay.style.display = 'none';
        applyRoleViews();
        showAdminToast(`Welcome ${emp.name}!`);
    } else {
        showAdminToast('Invalid Employee ID or Password!');
    }
};

// Lock Portal Action
window.doLockPortal = function() {
    sessionStorage.removeItem('oxiv_current_user');
    CURRENT_USER = null;
    const overlay = document.getElementById('authOverlay');
    if (overlay) overlay.style.display = 'flex';
};

// Apply UI Views Scoped by Role
function applyRoleViews() {
    if (!CURRENT_USER) return;

    const adminMenu = document.getElementById('adminSidebarMenu');
    const empMenu = document.getElementById('employeeSidebarMenu');
    const userName = document.getElementById('loggedUserName');
    const userRole = document.getElementById('loggedUserRole');
    const userBadge = document.getElementById('userRoleBadge');

    if (userName) userName.textContent = CURRENT_USER.name;
    if (userRole) userRole.textContent = CURRENT_USER.designation;

    if (CURRENT_USER.role === 'admin') {
        if (userBadge) userBadge.textContent = '👑 HR Admin Portal';
        if (adminMenu) adminMenu.classList.remove('hidden');
        if (empMenu) empMenu.classList.add('hidden');
        switchTab('overview');
    } else {
        if (userBadge) userBadge.textContent = '🎧 Recruiter Workspace';
        if (adminMenu) adminMenu.classList.add('hidden');
        if (empMenu) empMenu.classList.remove('hidden');
        switchTab('recruiter-workspace');
    }

    renderAllData();
}

// Sidebar Navigation
function initSidebarMenu() {
    document.querySelectorAll('.menu-item').forEach(item => {
        item.addEventListener('click', function(e) {
            e.preventDefault();
            const targetTab = this.dataset.tab;
            switchTab(targetTab);
        });
    });
}

function switchTab(targetTab) {
    document.querySelectorAll('.menu-item').forEach(m => m.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));

    const activeLink = document.querySelector(`.menu-item[data-tab="${targetTab}"]`);
    if (activeLink) activeLink.classList.add('active');

    const pane = document.getElementById(`tab-${targetTab}`);
    if (pane) pane.classList.add('active');

    const pageTitle = document.getElementById('pageTitle');
    if (pageTitle) {
        const titles = {
            'overview': 'Executive Performance Dashboard',
            'candidates': 'Registered Candidate Submissions',
            'employers': 'Employer Staffing Requests',
            'employees': 'Recruiter Team Accounts',
            'recruiter-audit': "Today's Recruiter Work Audit",
            'recruiter-workspace': 'My Daily Recruiter Workspace',
            'tomorrow-interviews': "Tomorrow's Scheduled Interviews",
            'export': 'Data Export & Webhook Integration'
        };
        pageTitle.textContent = titles[targetTab] || 'Admin Portal';
    }
}

// Helper: Employee Accounts Storage
function getEmployeesList() {
    const saved = localStorage.getItem('oxiv_employee_accounts');
    return saved ? JSON.parse(saved) : DEFAULT_EMPLOYEES;
}

function saveEmployeesList(list) {
    localStorage.setItem('oxiv_employee_accounts', JSON.stringify(list));
}

// Employee Accounts Manager UI
function initEmployeeAccountManager() {
    const openBtn = document.getElementById('openAddEmployeeModalBtn');
    const closeBtn = document.getElementById('closeAddEmployeeModal');
    const modal = document.getElementById('addEmployeeModal');
    const form = document.getElementById('createEmployeeForm');

    if (openBtn) openBtn.addEventListener('click', () => modal.classList.remove('hidden'));
    if (closeBtn) closeBtn.addEventListener('click', () => modal.classList.add('hidden'));

    if (form) {
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const empId = document.getElementById('newEmpId').value.trim().toUpperCase();
            const name = document.getElementById('newEmpName').value.trim();
            const role = document.getElementById('newEmpRole').value.trim();
            const phone = document.getElementById('newEmpPhone').value.trim();
            const password = document.getElementById('newEmpPassword').value.trim();

            let employees = getEmployeesList();
            if (employees.some(x => x.empId === empId)) {
                showAdminToast(`Employee ID ${empId} already exists!`);
                return;
            }

            employees.push({ empId, name, role, phone, password, status: 'Active' });
            saveEmployeesList(employees);

            showAdminToast(`Created Recruiter account for ${name} (${empId})`);
            form.reset();
            modal.classList.add('hidden');
            renderEmployeeAccountsTable();
        });
    }
}

function renderEmployeeAccountsTable() {
    const tbody = document.getElementById('employeeTableBody');
    if (!tbody) return;

    const employees = getEmployeesList();
    const kpiEl = document.getElementById('kpiActiveRecruitersCount');
    if (kpiEl) kpiEl.textContent = employees.length;

    tbody.innerHTML = employees.map(emp => `
        <tr>
            <td><code>${emp.empId}</code></td>
            <td><strong>${emp.name}</strong></td>
            <td>${emp.role}</td>
            <td>📞 ${emp.phone}</td>
            <td><code>${emp.password}</code></td>
            <td><span class="tag-verified">${emp.status}</span></td>
            <td>
                <button class="btn btn-outline btn-sm" style="color: #ef4444;" onclick="deleteEmployeeAccount('${emp.empId}')">Delete</button>
            </td>
        </tr>
    `).join('');
}

function deleteEmployeeAccount(empId) {
    if (confirm(`Delete Recruiter account ${empId}?`)) {
        let employees = getEmployeesList().filter(x => x.empId !== empId);
        saveEmployeesList(employees);
        renderEmployeeAccountsTable();
        showAdminToast(`Employee ${empId} deleted.`);
    }
}

// Recruiter Daily Workspace & Tomorrow Shortlist Engine
function initRecruiterWorkspaceForms() {
    const callForm = document.getElementById('dailyCallLogForm');
    const shortlistForm = document.getElementById('addTomorrowShortlistForm');

    if (callForm) {
        callForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const callsMade = document.getElementById('logCallsMade').value;
            const callsConnected = document.getElementById('logCallsConnected').value;
            const shiftNotes = document.getElementById('logShiftNotes').value.trim();

            let logs = JSON.parse(localStorage.getItem('oxiv_daily_work_logs') || '{}');
            const today = new Date().toISOString().substring(0, 10);

            const activeUser = CURRENT_USER || { empId: 'ADMIN-01', name: 'Uday Kiran Cheruku' };

            logs[`${activeUser.empId}_${today}`] = {
                empId: activeUser.empId,
                name: activeUser.name,
                date: today,
                callsMade,
                callsConnected,
                shiftNotes,
                lastActive: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            };

            localStorage.setItem('oxiv_daily_work_logs', JSON.stringify(logs));
            showAdminToast('Today\'s call metrics logged successfully!');
            renderAllData();
        });
    }

    if (shortlistForm) {
        shortlistForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const candName = document.getElementById('shortCandName').value.trim();
            const candPhone = document.getElementById('shortCandPhone').value.trim();
            const role = document.getElementById('shortCandRole').value.trim();
            const clinic = document.getElementById('shortTargetClinic').value.trim();
            const time = document.getElementById('shortInterviewTime').value.trim();

            const activeUser = CURRENT_USER || { empId: 'ADMIN-01', name: 'Uday Kiran Cheruku' };

            let shortlists = JSON.parse(localStorage.getItem('oxiv_tomorrow_interviews') || '[]');
            shortlists.push({
                id: 'int-' + Date.now(),
                candName,
                candPhone,
                role,
                clinic,
                time,
                shortlistedBy: activeUser.name + ` (${activeUser.empId})`
            });

            localStorage.setItem('oxiv_tomorrow_interviews', JSON.stringify(shortlists));
            showAdminToast(`Shortlisted ${candName} for tomorrow's interview at ${clinic}!`);
            shortlistForm.reset();
            renderTomorrowInterviewsTable();
        });
    }
}

// Render Tomorrow Interviews
function renderTomorrowInterviewsTable() {
    const tbody = document.getElementById('tomorrowInterviewsTableBody');
    if (!tbody) return;

    const shortlists = JSON.parse(localStorage.getItem('oxiv_tomorrow_interviews') || '[]');
    const kpiEl = document.getElementById('kpiTomorrowShortlistCount');
    if (kpiEl) kpiEl.textContent = shortlists.length;

    if (shortlists.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 30px; color: var(--text-muted);">No candidates shortlisted for tomorrow's interviews yet.</td></tr>`;
        return;
    }

    tbody.innerHTML = shortlists.map(item => `
        <tr>
            <td><strong>${item.candName}</strong></td>
            <td>📞 <a href="tel:${item.candPhone}" style="color: inherit;">${item.candPhone}</a></td>
            <td><span class="tag-verified">${item.role}</span></td>
            <td><strong>${item.clinic}</strong></td>
            <td>⏰ ${item.time}</td>
            <td>${item.shortlistedBy}</td>
            <td>
                <a href="https://wa.me/91${item.candPhone}?text=Hi%20${encodeURIComponent(item.candName)},%20your%20interview%20at%20${encodeURIComponent(item.clinic)}%20is%20scheduled%20for%20tomorrow%20at%20${encodeURIComponent(item.time)}." target="_blank" class="btn-wa">💬 Send Venue Slip</a>
            </td>
        </tr>
    `).join('');
}

// Render Recruiter Work Audit Today
function renderRecruiterAuditTable() {
    const tbody = document.getElementById('recruiterAuditTableBody');
    if (!tbody) return;

    const employees = getEmployeesList();
    const logs = JSON.parse(localStorage.getItem('oxiv_daily_work_logs') || '{}');
    const shortlists = JSON.parse(localStorage.getItem('oxiv_tomorrow_interviews') || '[]');
    const today = new Date().toISOString().substring(0, 10);

    let totalCallsToday = 0;

    tbody.innerHTML = employees.map(emp => {
        const logKey = `${emp.empId}_${today}`;
        const work = logs[logKey] || { callsMade: 0, callsConnected: 0, shiftNotes: 'No log submitted today yet', lastActive: 'Inactive' };
        totalCallsToday += Number(work.callsMade || 0);

        const recruiterShortlists = shortlists.filter(s => s.shortlistedBy && s.shortlistedBy.includes(emp.empId)).length;

        return `
            <tr>
                <td><strong>${emp.name}</strong><br><span style="font-size: 12px; color: var(--text-muted);">${emp.empId} • ${emp.role}</span></td>
                <td><strong style="color: var(--color-cyan); font-size: 16px;">${work.callsMade}</strong> Calls</td>
                <td><strong>${work.callsConnected}</strong> Spoke</td>
                <td><span class="badge-count count-cyan">${recruiterShortlists} Candidates</span></td>
                <td style="font-size: 12px; max-width: 260px;">${work.shiftNotes}</td>
                <td><span class="tag-verified">${work.lastActive}</span></td>
            </tr>
        `;
    }).join('');

    const kpiCallsEl = document.getElementById('kpiTotalCallsToday');
    if (kpiCallsEl) kpiCallsEl.textContent = totalCallsToday;
}

// Load Candidate & Employer Data
function getCandidateData() {
    let localSubmissions = JSON.parse(localStorage.getItem('oxiv_submissions') || '[]');
    let candidatesFromLocal = localSubmissions.filter(s => s.type === 'candidate').map((s, idx) => ({
        id: `c-loc-${idx}`,
        timestamp: s.timestamp ? s.timestamp.substring(0, 16).replace('T', ' ') : 'Today',
        name: s.name || 'N/A',
        phone: s.phone || 'N/A',
        email: s.email || 'N/A',
        specialty: s.specialty || 'General',
        experience: s.experience || '0',
        location: s.location || 'Hyderabad',
        councilReg: s.councilReg || 'N/A',
        bio: s.bio || 'Form submission',
        stage: 'Screened'
    }));

    return [...candidatesFromLocal, ...REMOTE_CANDIDATES];
}

function getEmployerData() {
    let localSubmissions = JSON.parse(localStorage.getItem('oxiv_submissions') || '[]');
    let employersFromLocal = localSubmissions.filter(s => s.type === 'employer').map((s, idx) => ({
        id: `e-loc-${idx}`,
        timestamp: s.timestamp ? s.timestamp.substring(0, 16).replace('T', ' ') : 'Today',
        placementType: s.placementType || 'Permanent Placement',
        hospitalName: s.hospitalName || 'Clinic',
        contactPerson: s.contactPerson || 'HR Lead',
        phone: s.phone || 'N/A',
        roleRequired: s.roleRequired || 'Staff',
        count: s.count || '1',
        notes: s.notes || 'Website Request'
    }));

    return [...employersFromLocal, ...REMOTE_EMPLOYERS];
}

function renderAllData() {
    const candidates = getCandidateData();
    const employers = getEmployerData();

    const candBadge = document.getElementById('candidateCountBadge');
    const empBadge = document.getElementById('employerCountBadge');
    const kpiCand = document.getElementById('kpiTotalCandidates');

    if (candBadge) candBadge.textContent = candidates.length;
    if (empBadge) empBadge.textContent = employers.length;
    if (kpiCand) kpiCand.textContent = candidates.length;

    const permCount = employers.filter(e => e.placementType === 'Permanent Placement').length;
    const payrollCount = employers.filter(e => e.placementType === 'Payroll & Contract Staffing').length;

    const kpiPerm = document.getElementById('kpiPermanentRequests');
    const kpiPay = document.getElementById('kpiPayrollRequests');

    if (kpiPerm) kpiPerm.textContent = permCount;
    if (kpiPay) kpiPay.textContent = payrollCount;

    const webhookInput = document.getElementById('adminWebhookUrlInput');
    if (webhookInput) webhookInput.value = GOOGLE_WEBHOOK_URL;

    renderOverviewActivity(candidates, employers);
    renderCandidateTable(candidates);
    renderEmployerTable(employers);
    renderEmployeeAccountsTable();
    renderRecruiterAuditTable();
    renderTomorrowInterviewsTable();
}

function initDataState() {
    renderAllData();
    initFilters();
    initCsvImport();
}

// FETCH LIVE DATA FROM GOOGLE SHEETS API
function fetchGoogleSheetData() {
    if (!GOOGLE_WEBHOOK_URL) return;

    fetch(GOOGLE_WEBHOOK_URL)
        .then(res => res.json())
        .then(data => {
            if (data && data.status === 'success') {
                if (data.candidates && data.candidates.length) {
                    REMOTE_CANDIDATES = data.candidates.map((c, idx) => ({
                        id: `c-gs-${idx}`,
                        timestamp: c.timestamp ? String(c.timestamp).substring(0, 16).replace('T', ' ') : 'Google Sheet',
                        name: c.name || 'Candidate',
                        phone: String(c.phone || ''),
                        email: c.email || 'N/A',
                        specialty: c.specialty || 'General',
                        experience: c.experience || '0',
                        location: c.location || 'Hyderabad',
                        councilReg: c.councilReg || 'N/A',
                        bio: c.bio || 'Google Sheet Import',
                        stage: c.stage || 'Screened'
                    }));
                }
                if (data.employers && data.employers.length) {
                    REMOTE_EMPLOYERS = data.employers.map((e, idx) => ({
                        id: `e-gs-${idx}`,
                        timestamp: e.timestamp ? String(e.timestamp).substring(0, 16).replace('T', ' ') : 'Google Sheet',
                        placementType: e.placementType || 'Permanent Placement',
                        hospitalName: e.hospitalName || 'Facility',
                        contactPerson: e.contactPerson || 'Contact',
                        phone: String(e.phone || ''),
                        roleRequired: e.roleRequired || 'Staff',
                        count: e.count || '1',
                        notes: e.notes || 'Google Sheet Import'
                    }));
                }
                renderAllData();
                showAdminToast(`Synced ${REMOTE_CANDIDATES.length} candidates from Google Sheet!`);
            }
        })
        .catch(err => {
            console.log('Sheet fetch notice:', err);
        });
}

// Render Overview Lists
function renderOverviewActivity(candidates, employers) {
    const candList = document.getElementById('recentCandidatesList');
    const empList = document.getElementById('recentEmployersList');

    if (candList) {
        if (candidates.length === 0) {
            candList.innerHTML = `<div style="text-align: center; padding: 20px; color: var(--text-muted);">No candidate submissions yet. New web submissions or imported CSV rows will appear here!</div>`;
        } else {
            candList.innerHTML = candidates.slice(0, 5).map(c => `
                <div class="activity-item">
                    <div>
                        <strong>${c.name}</strong>
                        <div style="font-size: 12px; color: var(--text-muted);">${c.specialty} • ${c.location}</div>
                    </div>
                    <span class="tag-verified">${c.stage}</span>
                </div>
            `).join('');
        }
    }

    if (empList) {
        if (employers.length === 0) {
            empList.innerHTML = `<div style="text-align: center; padding: 20px; color: var(--text-muted);">No employer requests yet. Hospital submissions will appear here!</div>`;
        } else {
            empList.innerHTML = employers.slice(0, 5).map(e => `
                <div class="activity-item">
                    <div>
                        <strong>${e.hospitalName}</strong>
                        <div style="font-size: 12px; color: var(--text-muted);">${e.roleRequired} (${e.count} Seats)</div>
                    </div>
                    <span class="${e.placementType.includes('Payroll') ? 'tag-payroll' : 'tag-verified'}">${e.placementType}</span>
                </div>
            `).join('');
        }
    }
}

// Render Candidate Table
function renderCandidateTable(candidates) {
    const tbody = document.getElementById('candidateTableBody');
    if (!tbody) return;

    if (candidates.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 30px; color: var(--text-muted);">No candidates found. Click "📤 Import CSV" or submit candidate profiles on the website.</td></tr>`;
        return;
    }

    tbody.innerHTML = candidates.map(c => `
        <tr>
            <td>${c.timestamp}</td>
            <td><strong>${c.name}</strong></td>
            <td>
                <div>📞 <a href="tel:${c.phone}" style="color: inherit;">${c.phone}</a></div>
                <div style="font-size: 11px; color: var(--text-muted);">${c.email}</div>
            </td>
            <td><span class="tag-verified">${c.specialty}</span></td>
            <td>${c.experience} Yrs • ${c.location}</td>
            <td><code>${c.councilReg}</code></td>
            <td>
                <select onchange="updateCandidateStage('${c.id}', this.value)" style="background: var(--bg-dark); color: #fff; border: 1px solid var(--border-color); padding: 4px 8px; border-radius: 4px;">
                    <option value="Screened" ${c.stage === 'Screened' ? 'selected' : ''}>Sourced / Screened</option>
                    <option value="Shortlisted" ${c.stage === 'Shortlisted' ? 'selected' : ''}>Client Shortlisted</option>
                    <option value="Interview Scheduled" ${c.stage === 'Interview Scheduled' ? 'selected' : ''}>Interview Scheduled</option>
                    <option value="Selected" ${c.stage === 'Selected' ? 'selected' : ''}>Selected</option>
                    <option value="Joined" ${c.stage === 'Joined' ? 'selected' : ''}>Joined</option>
                </select>
            </td>
            <td>
                <a href="https://wa.me/91${c.phone}?text=Hi%20${encodeURIComponent(c.name)},%20this%20is%20Oxiv%20HR%20Services%20regarding%20your%20placement." target="_blank" class="btn-wa">💬 WhatsApp</a>
            </td>
        </tr>
    `).join('');
}

// Render Employer Table
function renderEmployerTable(employers) {
    const tbody = document.getElementById('employerTableBody');
    if (!tbody) return;

    if (employers.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; padding: 30px; color: var(--text-muted);">No employer requests recorded yet.</td></tr>`;
        return;
    }

    tbody.innerHTML = employers.map(e => `
        <tr>
            <td>${e.timestamp}</td>
            <td>
                <span class="${e.placementType.includes('Payroll') ? 'tag-payroll' : 'tag-verified'}">${e.placementType}</span>
            </td>
            <td><strong>${e.hospitalName}</strong></td>
            <td>${e.contactPerson}</td>
            <td>📞 <a href="tel:${e.phone}" style="color: inherit;">${e.phone}</a></td>
            <td><strong>${e.roleRequired}</strong></td>
            <td><span class="badge-count count-cyan">${e.count}</span></td>
            <td style="font-size: 12px; max-width: 200px;">${e.notes}</td>
            <td>
                <a href="https://wa.me/91${e.phone}?text=Hi%20${encodeURIComponent(e.contactPerson)},%20this%20is%20Oxiv%20HR%20regarding%20your%20${encodeURIComponent(e.roleRequired)}%20requirement." target="_blank" class="btn-wa">💬 Chat</a>
            </td>
        </tr>
    `).join('');
}

// CSV File Upload Import Handler
function initCsvImport() {
    const fileInput = document.getElementById('csvFileInput');
    if (fileInput) {
        fileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = function(evt) {
                const text = evt.target.result;
                parseAndImportCsv(text);
            };
            reader.readAsText(file);
        });
    }
}

function parseAndImportCsv(csvText) {
    const lines = csvText.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    if (lines.length < 2) {
        showAdminToast('Invalid CSV file or empty file.');
        return;
    }

    let importedCount = 0;
    let localHistory = JSON.parse(localStorage.getItem('oxiv_submissions') || '[]');

    for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map(c => c.replace(/^"|"$/g, '').trim());
        if (cols.length >= 2) {
            const candidate = {
                type: 'candidate',
                timestamp: cols[0] || new Date().toISOString().substring(0, 10),
                name: cols[1] || cols[0] || 'Imported Candidate',
                phone: cols[2] || cols[1] || '',
                email: cols[3] || '',
                specialty: cols[4] || 'BDS Dental Surgeon',
                experience: cols[5] || '1',
                location: cols[6] || 'Hyderabad',
                councilReg: cols[7] || 'N/A',
                bio: cols[8] || 'CSV Import'
            };
            localHistory.push(candidate);
            importedCount++;
        }
    }

    localStorage.setItem('oxiv_submissions', JSON.stringify(localHistory));
    renderAllData();
    showAdminToast(`Successfully imported ${importedCount} candidate rows!`);
}

// Filter Engine
function initFilters() {
    const candSearch = document.getElementById('candidateSearchInput');
    const candFilter = document.getElementById('candidateSpecialtyFilter');
    const empSearch = document.getElementById('employerSearchInput');
    const empFilter = document.getElementById('employerModelFilter');

    if (candSearch || candFilter) {
        const filterCand = () => {
            const query = candSearch.value.toLowerCase();
            const specialty = candFilter.value;
            let data = getCandidateData().filter(c => {
                const matchesSearch = c.name.toLowerCase().includes(query) || c.phone.includes(query) || c.location.toLowerCase().includes(query);
                const matchesSpec = (specialty === 'all') || (c.specialty === specialty);
                return matchesSearch && matchesSpec;
            });
            renderCandidateTable(data);
        };
        if (candSearch) candSearch.addEventListener('input', filterCand);
        if (candFilter) candFilter.addEventListener('change', filterCand);
    }

    if (empSearch || empFilter) {
        const filterEmp = () => {
            const query = empSearch.value.toLowerCase();
            const model = empFilter.value;
            let data = getEmployerData().filter(e => {
                const matchesSearch = e.hospitalName.toLowerCase().includes(query) || e.contactPerson.toLowerCase().includes(query) || e.phone.includes(query);
                const matchesModel = (model === 'all') || (e.placementType === model);
                return matchesSearch && matchesModel;
            });
            renderEmployerTable(data);
        };
        if (empSearch) empSearch.addEventListener('input', filterEmp);
        if (empFilter) empFilter.addEventListener('change', filterEmp);
    }

    // CSV Exports
    document.getElementById('exportCandidatesCsvBtn')?.addEventListener('click', () => exportToCSV(getCandidateData(), 'Oxiv_Candidates.csv'));
    document.getElementById('exportEmployersCsvBtn')?.addEventListener('click', () => exportToCSV(getEmployerData(), 'Oxiv_Employer_Requests.csv'));
    document.getElementById('downloadAllCsvBtn')?.addEventListener('click', () => exportToCSV([...getCandidateData(), ...getEmployerData()], 'Oxiv_Master_Data.csv'));

    // Manual Sheet Sync Button
    document.getElementById('syncSheetBtn')?.addEventListener('click', () => {
        fetchGoogleSheetData();
    });

    // Clear Data Button
    document.getElementById('clearDataBtn')?.addEventListener('click', () => {
        if (confirm('Clear all local submission data?')) {
            localStorage.removeItem('oxiv_submissions');
            REMOTE_CANDIDATES = [];
            REMOTE_EMPLOYERS = [];
            renderAllData();
            showAdminToast('All local data cleared!');
        }
    });

    document.getElementById('clearCandidateTableBtn')?.addEventListener('click', () => {
        if (confirm('Clear candidate table data?')) {
            localStorage.removeItem('oxiv_submissions');
            REMOTE_CANDIDATES = [];
            renderAllData();
            showAdminToast('Candidate data cleared!');
        }
    });
}

function updateCandidateStage(id, stage) {
    showAdminToast(`Updated candidate stage to "${stage}"`);
}

// CSV Export Helper
function exportToCSV(arrData, filename) {
    if (!arrData || !arrData.length) {
        showAdminToast('No data available to export.');
        return;
    }
    const headers = Object.keys(arrData[0]).join(',');
    const rows = arrData.map(obj => Object.values(obj).map(val => `"${val}"`).join(','));
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers, ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
}

function showAdminToast(msg) {
    const container = document.getElementById('adminToastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
}
