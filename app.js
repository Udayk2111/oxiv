/* ==========================================================================
   Oxiv HR & Recruitment Services - Official Website JavaScript Engine
   Includes Dental Vacancies, Google Sheets Auto-Sync & Instant Email Alerts
   ========================================================================== */

// --- CONFIGURATION & GOOGLE SHEETS WEBHOOK URL ---
// Configured with user's official production Webhook endpoint
let GOOGLE_WEBHOOK_URL = localStorage.getItem('oxiv_webhook_url') || 'https://script.google.com/macros/s/AKfycbwWauULexDVgJqAklqaKFd_Nofj4D_JalY1jbiVc3zpGUc5U2_sEgh0mNM-3IdstpKEww/exec';

// --- OXIV WORKSPACE (RECRUITMENT & SALES SYSTEM) INTEGRATION ---
// Set this to the address of the Oxiv Workspace server, e.g. 'https://app.oxivhr.com'.
// When set, website forms are also sent straight into the system (candidates and
// hospital leads), the job board shows live openings, and the tracker shows real status.
// Leave it empty to keep the website working exactly as before (Google Sheet only).
const CRM_API_BASE = '';

function escHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// --- SEED JOB OPENINGS DATA (Healthcare & Dental) ---
const JOB_OPENINGS = [
    {
        id: 'job-d1',
        title: 'BDS Resident Dental Surgeon',
        category: 'dental',
        hospital: 'Dantam Dental Clinics',
        location: 'Gachibowli, Hyderabad',
        experience: '1 - 4 Years',
        salary: '₹40,000 - ₹60,000 / month',
        shifts: 'Clinic OPD Hours',
        qualification: 'BDS with DCI State Registration',
        urgent: true
    },
    {
        id: 'job-d2',
        title: 'MDS Endodontist Specialist',
        category: 'dental',
        hospital: 'Galaxy Dental',
        location: 'Jubilee Hills, Hyderabad',
        experience: '3 - 8 Years',
        salary: '₹75,000 - ₹1,20,000 / month',
        shifts: 'Consultation Hours',
        qualification: 'MDS Endodontics / Conservative Dentistry',
        urgent: true
    },
    {
        id: 'job-d3',
        title: 'Chairside Dental Assistant (Payroll)',
        category: 'dental',
        hospital: 'National Dental Clinic',
        location: 'Madhapur, Hyderabad',
        experience: '1 - 3 Years',
        salary: '₹22,000 - ₹32,000 / month',
        shifts: 'Oxiv Managed Payroll',
        qualification: 'Diploma in Dental Hygiene / Assisting',
        urgent: false
    },
    {
        id: 'job-1',
        title: 'ICU Staff Nurse (Payroll Staffing)',
        category: 'nursing',
        hospital: 'Care Hospitals',
        location: 'Gachibowli, Hyderabad',
        experience: '2 - 5 Years',
        salary: '₹30,000 - ₹45,000 / month',
        shifts: 'Oxiv Managed Payroll',
        qualification: 'B.Sc Nursing / GNM with TSNC Registration',
        urgent: true
    },
    {
        id: 'job-2',
        title: 'Resident Medical Officer (RMO)',
        category: 'doctors',
        hospital: 'Apollo Hospitals',
        location: 'Jubilee Hills, Hyderabad',
        experience: '1 - 4 Years',
        salary: '₹65,000 - ₹90,000 / month',
        shifts: 'Night / Day Duty Shifts',
        qualification: 'MBBS with Medical Council Registration',
        urgent: true
    },
    {
        id: 'job-3',
        title: 'CT / MRI Radiology Technologist',
        category: 'technicians',
        hospital: 'AIG Hospitals',
        location: 'Gachibowli, Hyderabad',
        experience: '2 - 6 Years',
        salary: '₹35,000 - ₹50,000 / month',
        shifts: 'General Shift',
        qualification: 'B.Sc Radiography & Imaging Technology',
        urgent: false
    }
];

// --- SEED TRACKER DATABASE (For Candidate Application Lookup) ---
const TRACKER_DB = {
    '8309972506': {
        name: 'Dr. Ananya Sharma',
        role: 'BDS Resident Dental Surgeon',
        hospital: 'Dantam Dental Clinics - Gachibowli',
        appId: 'OXIV-2026-881',
        appliedDate: '28 July 2026',
        currentStageStep: 4, // 1: Screening, 2: Shortlisted, 3: Interview, 4: Selected, 5: Joined
        statusTitle: 'Selected & Offer Issued',
        statusDetail: 'Congratulations! You have been selected for Permanent Placement at Dantam Dental Clinics.'
    },
    '8985348506': {
        name: 'Dr. Vikram Reddy',
        role: 'Resident Medical Officer (RMO)',
        hospital: 'Care Hospitals - Gachibowli',
        appId: 'OXIV-2026-904',
        appliedDate: '29 July 2026',
        currentStageStep: 3,
        statusTitle: 'Client Interview Scheduled',
        statusDetail: 'Interview scheduled tomorrow at Care Hospitals Gachibowli. Reporting time: 10:30 AM.'
    }
};

// --- INITIALIZATION ON DOM READY ---
document.addEventListener('DOMContentLoaded', () => {
    initNavigation();
    renderJobs('all');
    loadLiveJobs();
    initJobCategoryTabs();
    initModals();
    initForms();
    initTracker();
    initHeroSearch();
    initWebhookModal();
});

// --- NAVIGATION LOGIC ---
function initNavigation() {
    const mobileToggle = document.getElementById('mobileToggle');
    const navLinks = document.getElementById('navLinks');

    if (mobileToggle && navLinks) {
        mobileToggle.addEventListener('click', () => {
            navLinks.classList.toggle('show');
        });
    }

    // Smooth scroll for nav items
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', function(e) {
            const targetId = this.getAttribute('href');
            if (targetId === '#') return;
            
            const targetEl = document.querySelector(targetId);
            if (targetEl) {
                e.preventDefault();
                if (navLinks) navLinks.classList.remove('show');
                
                // Active class update
                document.querySelectorAll('.nav-item').forEach(item => item.classList.remove('active'));
                if (this.classList.contains('nav-item')) this.classList.add('active');

                targetEl.scrollIntoView({ behavior: 'smooth' });
            }
        });
    });
}

// --- RENDER JOBS GRID ---
function renderJobs(categoryFilter = 'all', searchQuery = '') {
    const jobsGrid = document.getElementById('jobsGrid');
    if (!jobsGrid) return;

    let filtered = JOB_OPENINGS.filter(job => {
        const matchesCategory = (categoryFilter === 'all') || (job.category === categoryFilter);
        const matchesSearch = !searchQuery || 
            job.title.toLowerCase().includes(searchQuery.toLowerCase()) || 
            job.location.toLowerCase().includes(searchQuery.toLowerCase()) || 
            job.hospital.toLowerCase().includes(searchQuery.toLowerCase());
        return matchesCategory && matchesSearch;
    });

    if (filtered.length === 0) {
        jobsGrid.innerHTML = `
            <div style="grid-column: 1/-1; text-align: center; padding: 40px; background: #ffffff; border-radius: 16px; border: 1px dashed var(--border-light);">
                <h3>No Vacancies Found</h3>
                <p style="color: var(--text-muted); margin-top: 8px;">Try searching for a different role or location, or submit your resume directly for upcoming opportunities.</p>
                <button class="btn btn-primary" style="margin-top: 16px;" onclick="openModal('candidateModal')">Submit Resume Now</button>
            </div>
        `;
        return;
    }

    jobsGrid.innerHTML = filtered.map(job => `
        <div class="job-card">
            <div>
                ${job.urgent ? '<span class="job-badge">Urgent Requirement</span>' : '<span class="job-badge" style="background: rgba(0,59,100,0.1); color: var(--color-navy);">Full Time</span>'}
                <h3 class="job-title">${escHtml(job.title)}</h3>
                <div class="job-meta">
                    <span>🏥 ${escHtml(job.hospital)}</span>
                    <span>📍 ${escHtml(job.location)}</span>
                </div>
                <div class="job-details-list">
                    <div><strong>Exp:</strong> ${escHtml(job.experience)}</div>
                    <div><strong>Qualification:</strong> ${escHtml(job.qualification)}</div>
                    <div><strong>Shifts:</strong> ${escHtml(job.shifts)}</div>
                </div>
            </div>
            <div class="job-card-footer">
                <div class="job-salary">${escHtml(job.salary)}</div>
                <button class="btn btn-outline" data-job-id="${escHtml(job.id)}" data-job-title="${escHtml(job.title)}" onclick="openJobApplyModal(this.dataset.jobId, this.dataset.jobTitle)">Quick Apply</button>
            </div>
        </div>
    `).join('');
}

// --- LIVE JOBS FROM OXIV WORKSPACE ---
function loadLiveJobs() {
    if (!CRM_API_BASE) return;
    const inr = n => new Intl.NumberFormat('en-IN').format(n);
    fetch(CRM_API_BASE + '/api/public/jobs')
        .then(res => res.ok ? res.json() : Promise.reject(new Error('HTTP ' + res.status)))
        .then(jobs => {
            if (!Array.isArray(jobs)) return;
            JOB_OPENINGS.length = 0;
            jobs.forEach(j => JOB_OPENINGS.push({
                id: String(j.id),
                title: j.title,
                category: j.category || 'all',
                hospital: j.hospital,
                location: j.location || 'Hyderabad',
                experience: (j.experience_min != null || j.experience_max != null) ? `${j.experience_min ?? 0} - ${j.experience_max ?? '+'} Years` : 'Any',
                salary: (j.salary_min || j.salary_max) ? `₹${inr(j.salary_min || 0)} - ₹${inr(j.salary_max || j.salary_min)} / month` : 'Best in industry',
                shifts: j.shift || (j.engagement_model === 'contract' ? 'Oxiv Managed Payroll' : 'Full Time'),
                qualification: j.qualification || 'As per role',
                urgent: Boolean(j.urgent)
            }));
            const active = document.querySelector('#jobCategoryTabs .tab-btn.active');
            renderJobs(active ? active.dataset.category : 'all');
        })
        .catch(err => console.error('Could not load live jobs:', err));
}

// --- JOB CATEGORY TABS ---
function initJobCategoryTabs() {
    const tabs = document.querySelectorAll('#jobCategoryTabs .tab-btn');
    tabs.forEach(tab => {
        tab.addEventListener('click', function() {
            tabs.forEach(t => t.classList.remove('active'));
            this.classList.add('active');
            const category = this.dataset.category;
            renderJobs(category);
        });
    });
}

// --- HERO SEARCH ---
function initHeroSearch() {
    const heroSearchBtn = document.getElementById('heroSearchBtn');
    const heroSearchInput = document.getElementById('heroSearchInput');
    const heroLocationSelect = document.getElementById('heroLocationSelect');

    if (heroSearchBtn) {
        heroSearchBtn.addEventListener('click', () => {
            const query = heroSearchInput.value.trim();
            const location = heroLocationSelect.value;
            const fullSearch = (query + ' ' + location).trim();

            renderJobs('all', fullSearch);
            
            const jobsSection = document.getElementById('jobs');
            if (jobsSection) jobsSection.scrollIntoView({ behavior: 'smooth' });
        });
    }
}

// --- MODAL CONTROLS ---
function initModals() {
    const candBtn = document.getElementById('openCandidateModalBtn');
    const footerCandBtn = document.getElementById('footerSubmitResume');
    if (candBtn) candBtn.addEventListener('click', () => openModal('candidateModal'));
    if (footerCandBtn) footerCandBtn.addEventListener('click', (e) => { e.preventDefault(); openModal('candidateModal'); });

    const empBtn = document.getElementById('openEmployerModalBtn');
    if (empBtn) empBtn.addEventListener('click', () => openEmployerModalWithType('Permanent Placement'));

    document.getElementById('closeCandidateModal')?.addEventListener('click', () => closeModal('candidateModal'));
    document.getElementById('closeEmployerModal')?.addEventListener('click', () => closeModal('employerModal'));
    document.getElementById('closeJobApplyModal')?.addEventListener('click', () => closeModal('jobApplyModal'));
    document.getElementById('closeWebhookModal')?.addEventListener('click', () => closeModal('webhookModal'));

    document.querySelectorAll('.modal-overlay').forEach(modal => {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeModal(modal.id);
        });
    });
}

function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove('hidden');
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.add('hidden');
}

function openEmployerModalWithType(placementType) {
    const select = document.getElementById('modPlacementType');
    const headerTitle = document.getElementById('modEmployerHeaderTitle');
    
    if (select) select.value = placementType;
    if (headerTitle) headerTitle.textContent = `Request ${placementType}`;

    openModal('employerModal');
}

function openJobApplyModal(jobId, jobTitle) {
    document.getElementById('applyJobId').value = jobId;
    document.getElementById('jobApplyTitle').textContent = `Apply for ${jobTitle}`;
    openModal('jobApplyModal');
}

// --- WEBHOOK CONFIG MODAL ---
function initWebhookModal() {
    const btn = document.getElementById('openWebhookModalBtn');
    const input = document.getElementById('webhookUrlInput');
    const form = document.getElementById('webhookConfigForm');

    if (btn) {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            if (input) input.value = GOOGLE_WEBHOOK_URL;
            openModal('webhookModal');
        });
    }

    if (form) {
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const url = input.value.trim();
            GOOGLE_WEBHOOK_URL = url;
            localStorage.setItem('oxiv_webhook_url', url);
            showToast('Google Sheets Webhook URL saved successfully!');
            closeModal('webhookModal');
        });
    }
}

// --- DISPATCH WEBHOOK DATA (TO GOOGLE SHEETS & EMAIL TRIGGER) ---
function sendToWebhook(payload) {
    // Local backup storage
    let localHistory = JSON.parse(localStorage.getItem('oxiv_submissions') || '[]');
    localHistory.push({ ...payload, timestamp: new Date().toISOString() });
    localStorage.setItem('oxiv_submissions', JSON.stringify(localHistory));

    if (GOOGLE_WEBHOOK_URL) {
        fetch(GOOGLE_WEBHOOK_URL, {
            method: 'POST',
            mode: 'no-cors',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        })
        .then(() => {
            console.log('Webhook successfully dispatched to Google Sheet & udaykirancheruku@oxivhr.com.');
        })
        .catch(err => {
            console.error('Webhook error:', err);
        });
    }

    sendToWorkspace(payload);
}

// --- SEND TO OXIV WORKSPACE (candidates and hospital leads) ---
function sendToWorkspace(payload) {
    if (!CRM_API_BASE) return;
    const path = payload.type === 'employer' ? '/api/public/employer-requests' : '/api/public/candidates';
    fetch(CRM_API_BASE + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    })
    .then(res => { if (!res.ok) res.json().then(d => console.error('Workspace sync error:', d.error)); })
    .catch(err => console.error('Workspace sync error:', err));
}

// --- FORMS SUBMISSION ENGINE ---
function initForms() {
    // Candidate Resume Form
    const candForm = document.getElementById('candidateApplicationForm');
    if (candForm) {
        candForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const name = document.getElementById('candFullName').value.trim();
            const phone = document.getElementById('candPhone').value.trim();
            const email = document.getElementById('candEmail').value.trim();
            const specialty = document.getElementById('candSpecialty').value;
            const experience = document.getElementById('candExperience').value;
            const location = document.getElementById('candLocation').value.trim();
            const councilReg = document.getElementById('candCouncilReg').value.trim();
            const bio = document.getElementById('candBio').value.trim();

            const payload = {
                type: 'candidate',
                name, phone, email, specialty, experience, location, councilReg, bio
            };

            sendToWebhook(payload);

            TRACKER_DB[phone] = {
                name: name,
                role: specialty,
                hospital: 'Oxiv Recruiter Screening',
                appId: 'OXIV-2026-' + Math.floor(100 + Math.random() * 900),
                appliedDate: 'Just Now',
                currentStageStep: 1,
                statusTitle: 'Application Registered',
                statusDetail: 'Your resume has been registered and synced to Google Sheets. Instant alert sent to udaykirancheruku@oxivhr.com.'
            };

            showToast(`Thank you ${name}! Your details have been logged to Google Sheet & email alert sent to Oxiv HR.`);
            candForm.reset();
            closeModal('candidateModal');
        });
    }

    // Employer Quick Form
    const quickEmpForm = document.getElementById('quickEmployerForm');
    if (quickEmpForm) {
        quickEmpForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const placementType = document.getElementById('empPlacementType').value;
            const hospitalName = document.getElementById('empHospitalName').value.trim();
            const contactPerson = document.getElementById('empContactPerson').value.trim();
            const phone = document.getElementById('empPhone').value.trim();
            const roleRequired = document.getElementById('empRoleRequired').value;
            const count = document.getElementById('empCount').value;

            const payload = {
                type: 'employer',
                placementType, hospitalName, contactPerson, phone, roleRequired, count, notes: `Submitted via Quick Form (${placementType})`
            };

            sendToWebhook(payload);

            showToast(`${placementType} request received for ${hospitalName}! Logged to Google Sheet & email alert sent.`);
            quickEmpForm.reset();
        });
    }

    // Employer Modal Form
    const modalEmpForm = document.getElementById('modalEmployerForm');
    if (modalEmpForm) {
        modalEmpForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const placementType = document.getElementById('modPlacementType').value;
            const hospitalName = document.getElementById('modHospitalName').value.trim();
            const contactPerson = document.getElementById('modContactPerson').value.trim();
            const phone = document.getElementById('modPhone').value.trim();
            const roleRequired = document.getElementById('modRole').value;
            const count = document.getElementById('modCount').value;
            const notes = document.getElementById('modNotes').value.trim();

            const payload = {
                type: 'employer',
                placementType, hospitalName, contactPerson, phone, roleRequired, count, notes
            };

            sendToWebhook(payload);

            showToast(`${placementType} requirement submitted for ${hospitalName}. Recruiter notified via email!`);
            modalEmpForm.reset();
            closeModal('employerModal');
        });
    }

    // Quick Job Apply Form
    const applyForm = document.getElementById('quickJobApplyForm');
    if (applyForm) {
        applyForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const name = document.getElementById('applyCandName').value.trim();
            const phone = document.getElementById('applyCandPhone').value.trim();
            const experience = document.getElementById('applyCandExp').value;
            const jobId = document.getElementById('applyJobId').value;
            const job = JOB_OPENINGS.find(j => String(j.id) === String(jobId));

            const payload = {
                type: 'candidate',
                name, phone, specialty: job ? job.title : `Applied for ${jobId}`, experience, location: 'Hyderabad', bio: 'Quick Apply Submission', jobId
            };

            sendToWebhook(payload);

            showToast(`Application submitted for ${name}! Oxiv HR will call you.`);
            applyForm.reset();
            closeModal('jobApplyModal');
        });
    }

    // Contact Form
    const contactForm = document.getElementById('contactForm');
    if (contactForm) {
        contactForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const name = document.getElementById('contactName').value.trim();
            const email = document.getElementById('contactEmail').value.trim();
            const phone = document.getElementById('contactPhone').value.trim();
            const message = document.getElementById('contactMessage').value.trim();

            const payload = {
                type: 'candidate',
                name, phone, email, specialty: 'General Contact Inquiry', experience: '0', location: 'Hyderabad', bio: message
            };

            sendToWebhook(payload);

            showToast('Your message has been sent to udaykirancheruku@oxivhr.com.');
            contactForm.reset();
        });
    }
}

// --- CANDIDATE APPLICATION TRACKER ---
function initTracker() {
    const checkBtn = document.getElementById('checkStatusBtn');
    const input = document.getElementById('trackerInput');
    const resultDiv = document.getElementById('trackerResult');

    if (checkBtn && input && resultDiv) {
        checkBtn.addEventListener('click', () => {
            const val = input.value.trim();
            if (!val) {
                showToast('Please enter a valid phone number or Application ID.');
                return;
            }

            if (CRM_API_BASE) {
                checkLiveStatus(val, resultDiv);
                return;
            }

            const record = TRACKER_DB[val] || Object.values(TRACKER_DB).find(r => r.appId === val);

            if (record) {
                resultDiv.classList.remove('hidden');
                resultDiv.innerHTML = `
                    <div class="tracker-result-card">
                        <div class="tracker-header-info">
                            <div>
                                <h3 style="color: var(--color-navy); font-size: 20px;">${record.name}</h3>
                                <span style="font-size: 13px; color: var(--text-muted);">${record.role} • App ID: <strong>${record.appId}</strong></span>
                            </div>
                            <div style="text-align: right;">
                                <span class="tag-verified">${record.statusTitle}</span>
                                <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">Updated: ${record.appliedDate}</div>
                            </div>
                        </div>

                        <p style="font-size: 14px; color: var(--color-navy); background: var(--color-cyan-light); padding: 12px 16px; border-radius: 8px; margin-bottom: 20px;">
                            📌 <strong>Current Status:</strong> ${record.statusDetail}
                        </p>

                        <div class="timeline-steps">
                            <div class="step-item ${record.currentStageStep >= 1 ? (record.currentStageStep > 1 ? 'completed' : 'active') : ''}">
                                <div class="step-circle">${record.currentStageStep > 1 ? '✓' : '1'}</div>
                                <div class="step-label">Sourced / Screened</div>
                            </div>
                            <div class="step-item ${record.currentStageStep >= 2 ? (record.currentStageStep > 2 ? 'completed' : 'active') : ''}">
                                <div class="step-circle">${record.currentStageStep > 2 ? '✓' : '2'}</div>
                                <div class="step-label">Client Shortlisted</div>
                            </div>
                            <div class="step-item ${record.currentStageStep >= 3 ? (record.currentStageStep > 3 ? 'completed' : 'active') : ''}">
                                <div class="step-circle">${record.currentStageStep > 3 ? '✓' : '3'}</div>
                                <div class="step-label">Interview Venue</div>
                            </div>
                            <div class="step-item ${record.currentStageStep >= 4 ? (record.currentStageStep > 4 ? 'completed' : 'active') : ''}">
                                <div class="step-circle">${record.currentStageStep > 4 ? '✓' : '4'}</div>
                                <div class="step-label">Selected</div>
                            </div>
                            <div class="step-item ${record.currentStageStep >= 5 ? 'completed' : ''}">
                                <div class="step-circle">${record.currentStageStep >= 5 ? '✓' : '5'}</div>
                                <div class="step-label">Joined Clinic/Hospital</div>
                            </div>
                        </div>
                    </div>
                `;
            } else {
                resultDiv.classList.remove('hidden');
                resultDiv.innerHTML = `
                    <div class="tracker-result-card" style="text-align: center; border-color: rgba(239, 68, 68, 0.4);">
                        <h4 style="color: #ef4444; margin-bottom: 8px;">No Application Record Found</h4>
                        <p style="font-size: 14px; color: var(--text-muted);">No candidate record matching "${escHtml(val)}" was found in our active database.</p>
                        <p style="font-size: 13px; color: var(--text-muted); margin-top: 6px;">Try demo numbers: <strong>8309972506</strong> or <strong>8985348506</strong> or submit a new resume.</p>
                    </div>
                `;
            }
        });
    }
}

// --- LIVE APPLICATION STATUS FROM OXIV WORKSPACE ---
function checkLiveStatus(phone, resultDiv) {
    resultDiv.classList.remove('hidden');
    resultDiv.innerHTML = '<div class="tracker-result-card" style="text-align:center;">Checking status…</div>';
    fetch(CRM_API_BASE + '/api/public/status?phone=' + encodeURIComponent(phone))
        .then(res => res.json().then(data => res.ok ? data : Promise.reject(new Error(data.error || 'Lookup failed'))))
        .then(data => {
            if (!data.found) {
                resultDiv.innerHTML = `
                    <div class="tracker-result-card" style="text-align: center; border-color: rgba(239, 68, 68, 0.4);">
                        <h4 style="color: #ef4444; margin-bottom: 8px;">No Application Record Found</h4>
                        <p style="font-size: 14px; color: var(--text-muted);">Please enter the mobile number you registered with, or submit your resume.</p>
                    </div>`;
                return;
            }
            const labels = ['Sourced / Screened', 'Client Shortlisted', 'Interview Venue', 'Selected', 'Joined Clinic/Hospital'];
            const apps = data.applications.length ? data.applications : [{
                ref: data.ref, role: 'Profile registered', hospital: '', step: 1, status: 'Profile Registered', appliedOn: data.registeredOn
            }];
            resultDiv.innerHTML = apps.map(app => {
                const step = app.step || 0;
                const closed = step === 0;
                const detail = closed
                    ? 'This application is closed. Our recruiters will contact you for other suitable openings.'
                    : app.interviewAt
                        ? `Interview scheduled on ${new Date(app.interviewAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}${app.hospital ? ' at ' + app.hospital : ''}.`
                        : `${app.status}${app.hospital ? ' – ' + app.hospital : ''}. An Oxiv recruiter will keep you updated.`;
                return `
                    <div class="tracker-result-card" style="margin-bottom: 16px;">
                        <div class="tracker-header-info">
                            <div>
                                <h3 style="color: var(--color-navy); font-size: 20px;">${escHtml(data.firstName)}</h3>
                                <span style="font-size: 13px; color: var(--text-muted);">${escHtml(app.role)} • Ref: <strong>${escHtml(app.ref)}</strong></span>
                            </div>
                            <div style="text-align: right;">
                                <span class="tag-verified">${escHtml(app.status)}</span>
                                <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">Applied: ${escHtml(app.appliedOn)}</div>
                            </div>
                        </div>
                        <p style="font-size: 14px; color: var(--color-navy); background: var(--color-cyan-light); padding: 12px 16px; border-radius: 8px; margin-bottom: 20px;">
                            📌 <strong>Current Status:</strong> ${escHtml(detail)}
                        </p>
                        ${closed ? '' : `<div class="timeline-steps">${labels.map((label, i) => {
                            const n = i + 1;
                            const cls = step > n || (n === 5 && step >= 5) ? 'completed' : step === n ? 'active' : '';
                            return `<div class="step-item ${cls}"><div class="step-circle">${step > n || (n === 5 && step >= 5) ? '✓' : n}</div><div class="step-label">${label}</div></div>`;
                        }).join('')}</div>`}
                    </div>`;
            }).join('');
        })
        .catch(err => {
            resultDiv.innerHTML = `<div class="tracker-result-card" style="text-align:center;">${escHtml(err.message)}</div>`;
        });
}

// --- TOAST NOTIFICATION SYSTEM ---
function showToast(message) {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;

    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(50px)';
        toast.style.transition = 'all 0.3s ease';
        setTimeout(() => toast.remove(), 300);
    }, 3500);
}
