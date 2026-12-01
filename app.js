/* ==========================================================================
   Oxiv HR & Recruitment Services - Public Website Script
   ========================================================================== */

const CONFIG = window.OXIV_CONFIG || {};
const API_URL = CONFIG.API_URL || '';
const WHATSAPP_NUMBER = CONFIG.WHATSAPP_NUMBER || '918985348506';
const MAX_RESUME_MB = 5;

// Shown if the live job list from the Google Sheet ("Jobs" tab) can't be loaded.
const FALLBACK_JOBS = [
    { title: 'BDS Resident Dental Surgeon', category: 'dental', hospital: 'Multi-chair Dental Clinic', location: 'Gachibowli, Hyderabad', experience: '1 - 4 Years', salary: '₹40,000 - ₹60,000 / month', shifts: 'Clinic OPD Hours', qualification: 'BDS with State Dental Council Registration', urgent: true },
    { title: 'MDS Endodontist', category: 'dental', hospital: 'Specialty Dental Centre', location: 'Jubilee Hills, Hyderabad', experience: '3 - 8 Years', salary: '₹75,000 - ₹1,20,000 / month', shifts: 'Consultation Hours', qualification: 'MDS Endodontics / Conservative Dentistry', urgent: true },
    { title: 'Chairside Dental Assistant', category: 'dental', hospital: 'Dental Clinic Chain', location: 'Madhapur, Hyderabad', experience: '1 - 3 Years', salary: '₹22,000 - ₹32,000 / month', shifts: 'Oxiv Managed Payroll', qualification: 'Diploma in Dental Hygiene / Assisting', urgent: false },
    { title: 'ICU Staff Nurse', category: 'nursing', hospital: 'Multi-specialty Hospital', location: 'Gachibowli, Hyderabad', experience: '2 - 5 Years', salary: '₹30,000 - ₹45,000 / month', shifts: 'Oxiv Managed Payroll', qualification: 'B.Sc Nursing / GNM with Nursing Council Registration', urgent: true },
    { title: 'Resident Medical Officer (RMO)', category: 'doctors', hospital: 'Tertiary Care Hospital', location: 'Jubilee Hills, Hyderabad', experience: '1 - 4 Years', salary: '₹65,000 - ₹90,000 / month', shifts: 'Day / Night Rotation', qualification: 'MBBS with Medical Council Registration', urgent: true },
    { title: 'CT / MRI Technologist', category: 'technicians', hospital: 'Super-specialty Hospital', location: 'Gachibowli, Hyderabad', experience: '2 - 6 Years', salary: '₹35,000 - ₹50,000 / month', shifts: 'General Shift', qualification: 'B.Sc Radiography & Imaging Technology', urgent: false }
];

let jobs = FALLBACK_JOBS;
let activeCategory = 'all';
let searchQuery = '';
let lastFocused = null;

document.addEventListener('DOMContentLoaded', () => {
    initNavigation();
    initJobTabs();
    initHeroSearch();
    initModals();
    initForms();
    renderJobs();
    loadLiveJobs();
    const year = document.getElementById('footerYear');
    if (year) year.textContent = new Date().getFullYear();
});

/* ---------------------------------------------------------- helpers -- */

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function normalizePhone(value) {
    let digits = String(value || '').replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
    if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    return /^[6-9]\d{9}$/.test(digits) ? digits : '';
}

function whatsappLink(text) {
    return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
}

/* ------------------------------------------------------- navigation -- */

function initNavigation() {
    const toggle = document.getElementById('mobileToggle');
    const navLinks = document.getElementById('navLinks');

    toggle?.addEventListener('click', () => {
        const open = navLinks.classList.toggle('show');
        toggle.setAttribute('aria-expanded', String(open));
    });

    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', e => {
            const id = anchor.getAttribute('href');
            if (id === '#') return;
            const target = document.querySelector(id);
            if (!target) return;
            e.preventDefault();
            navLinks?.classList.remove('show');
            toggle?.setAttribute('aria-expanded', 'false');
            target.scrollIntoView({ behavior: 'smooth' });
            history.replaceState(null, '', id);
        });
    });

    // Highlight the nav link of the section currently on screen.
    const navItems = [...document.querySelectorAll('.nav-item[href^="#"]')];
    const sections = navItems.map(a => document.querySelector(a.getAttribute('href'))).filter(Boolean);
    if ('IntersectionObserver' in window && sections.length) {
        const observer = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (!entry.isIntersecting) return;
                navItems.forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + entry.target.id));
            });
        }, { rootMargin: '-45% 0px -50% 0px' });
        sections.forEach(s => observer.observe(s));
    }
}

/* ------------------------------------------------------------- jobs -- */

async function loadLiveJobs() {
    if (!API_URL) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const res = await fetch(`${API_URL}?action=jobs`, { signal: controller.signal });
        const data = await res.json();
        if (data && data.status === 'success' && Array.isArray(data.jobs) && data.jobs.length) {
            jobs = data.jobs;
            renderJobs();
        }
    } catch (err) {
        // Keep the built-in list.
    } finally {
        clearTimeout(timer);
    }
}

function renderJobs() {
    const grid = document.getElementById('jobsGrid');
    if (!grid) return;

    const q = searchQuery.toLowerCase();
    const filtered = jobs.filter(job => {
        const inCategory = activeCategory === 'all' || job.category === activeCategory;
        const haystack = `${job.title} ${job.location} ${job.hospital} ${job.qualification}`.toLowerCase();
        const matches = !q || q.split(/\s+/).every(word => haystack.includes(word));
        return inCategory && matches;
    });

    grid.replaceChildren();

    if (!filtered.length) {
        const empty = el('div', 'jobs-empty');
        empty.append(
            el('h3', '', 'No matching openings right now'),
            el('p', '', 'New requirements come in every week. Submit your resume and we will call you when a matching role opens.')
        );
        const btn = el('button', 'btn btn-primary', 'Submit Resume');
        btn.type = 'button';
        btn.dataset.openModal = 'candidateModal';
        empty.append(btn);
        grid.append(empty);
        return;
    }

    filtered.forEach(job => {
        const card = el('article', 'job-card');
        const top = el('div');
        top.append(
            el('span', job.urgent ? 'job-badge' : 'job-badge job-badge-muted', job.urgent ? 'Urgent Requirement' : 'Full Time'),
            el('h3', 'job-title', job.title)
        );
        const meta = el('div', 'job-meta');
        meta.append(el('span', '', `🏥 ${job.hospital}`), el('span', '', `📍 ${job.location}`));
        const details = el('div', 'job-details-list');
        [['Exp', job.experience], ['Qualification', job.qualification], ['Shifts', job.shifts]].forEach(([label, value]) => {
            if (!value) return;
            const row = el('div');
            row.append(el('strong', '', `${label}: `), document.createTextNode(value));
            details.append(row);
        });
        top.append(meta, details);

        const footer = el('div', 'job-card-footer');
        const apply = el('button', 'btn btn-outline', 'Quick Apply');
        apply.type = 'button';
        apply.addEventListener('click', () => openJobApply(job));
        footer.append(el('div', 'job-salary', job.salary || ''), apply);

        card.append(top, footer);
        grid.append(card);
    });
}

function initJobTabs() {
    const tabs = document.querySelectorAll('#jobCategoryTabs .tab-btn');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => {
                t.classList.toggle('active', t === tab);
                t.setAttribute('aria-pressed', String(t === tab));
            });
            activeCategory = tab.dataset.category;
            renderJobs();
        });
    });
}

function initHeroSearch() {
    const form = document.getElementById('heroSearchForm');
    form?.addEventListener('submit', e => {
        e.preventDefault();
        const query = document.getElementById('heroSearchInput').value.trim();
        const location = document.getElementById('heroLocationSelect').value;
        searchQuery = `${query} ${location}`.trim();
        document.querySelector('#jobCategoryTabs .tab-btn[data-category="all"]')?.click();
        renderJobs();
        document.getElementById('jobs')?.scrollIntoView({ behavior: 'smooth' });
    });
}

/* ----------------------------------------------------------- modals -- */

function initModals() {
    document.addEventListener('click', e => {
        const opener = e.target.closest('[data-open-modal]');
        if (opener) {
            e.preventDefault();
            if (opener.dataset.employerType) setEmployerType(opener.dataset.employerType);
            openModal(opener.dataset.openModal);
            return;
        }
        if (e.target.closest('[data-close-modal]')) {
            closeModal(e.target.closest('.modal-overlay').id);
            return;
        }
        if (e.target.classList.contains('modal-overlay')) closeModal(e.target.id);
    });

    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        const open = document.querySelector('.modal-overlay:not(.hidden)');
        if (open) closeModal(open.id);
    });
}

function openModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    lastFocused = document.activeElement;
    modal.classList.remove('hidden');
    document.body.classList.add('modal-open');
    modal.querySelector('input:not([type="hidden"]):not([tabindex="-1"]), select, textarea')?.focus();
}

function closeModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.classList.add('hidden');
    document.body.classList.remove('modal-open');
    lastFocused?.focus?.();
}

function setEmployerType(type) {
    const select = document.getElementById('modPlacementType');
    if (select) select.value = type;
}

function openJobApply(job) {
    const form = document.getElementById('quickJobApplyForm');
    form.dataset.jobTitle = job.title;
    form.dataset.jobPlace = `${job.hospital}, ${job.location}`;
    document.getElementById('jobApplyTitle').textContent = `Apply: ${job.title}`;
    document.getElementById('jobApplySubtitle').textContent = `${job.hospital} • ${job.location}`;
    openModal('jobApplyModal');
}

/* ------------------------------------------------------------ forms -- */

function initForms() {
    // Live phone validation on every phone field.
    document.querySelectorAll('input[type="tel"]').forEach(input => {
        input.addEventListener('input', () => input.setCustomValidity(''));
        input.addEventListener('blur', () => {
            // Mark the field invalid (red outline via :invalid); the message shows on submit.
            if (input.value && !normalizePhone(input.value)) {
                input.setCustomValidity('Enter a valid 10-digit Indian mobile number.');
            }
        });
    });

    const resumeInput = document.getElementById('candResume');
    resumeInput?.addEventListener('change', () => {
        resumeInput.setCustomValidity('');
        const file = resumeInput.files[0];
        if (file && file.size > MAX_RESUME_MB * 1024 * 1024) {
            resumeInput.setCustomValidity(`Resume must be smaller than ${MAX_RESUME_MB} MB.`);
            resumeInput.reportValidity();
        }
    });

    bindForm('candidateApplicationForm', async form => {
        const payload = {
            type: 'candidate',
            name: val('candFullName'),
            phone: val('candPhone'),
            email: val('candEmail'),
            specialty: val('candSpecialty'),
            experience: val('candExperience'),
            location: val('candLocation'),
            councilReg: val('candCouncilReg'),
            bio: val('candBio'),
            source: 'Website - Resume form'
        };
        const file = resumeInput?.files[0];
        if (file) payload.resume = await readFile(file);
        return {
            payload,
            success: `Thank you, ${payload.name}! Our recruiter will call you within 24-48 hours.`,
            whatsapp: `Hi Oxiv HR, I'd like to apply. Name: ${payload.name}, Phone: ${payload.phone}, Role: ${payload.specialty}, Experience: ${payload.experience} yrs, City: ${payload.location}.`,
            modal: 'candidateModal'
        };
    });

    bindForm('modalEmployerForm', async () => {
        const payload = {
            type: 'employer',
            placementType: val('modPlacementType'),
            hospitalName: val('modHospitalName'),
            contactPerson: val('modContactPerson'),
            phone: val('modPhone'),
            email: val('modEmail'),
            roleRequired: val('modRole'),
            count: val('modCount'),
            notes: val('modNotes')
        };
        return {
            payload,
            success: `Thank you! Your staffing request for ${payload.hospitalName} has been received. We'll call you shortly.`,
            whatsapp: `Hi Oxiv HR, staffing request from ${payload.hospitalName} (${payload.contactPerson}, ${payload.phone}): ${payload.count} x ${payload.roleRequired}, ${payload.placementType}. ${payload.notes}`,
            modal: 'employerModal'
        };
    });

    bindForm('quickJobApplyForm', async form => {
        const title = form.dataset.jobTitle || '';
        const payload = {
            type: 'candidate',
            name: val('applyCandName'),
            phone: val('applyCandPhone'),
            specialty: title,
            experience: val('applyCandExp'),
            location: '',
            bio: `Quick apply: ${title} - ${form.dataset.jobPlace || ''}`,
            source: 'Website - Quick Apply'
        };
        return {
            payload,
            success: `Application sent for ${title}! Oxiv HR will call you soon.`,
            whatsapp: `Hi Oxiv HR, I'd like to apply for ${title} (${form.dataset.jobPlace || ''}). Name: ${payload.name}, Phone: ${payload.phone}, Experience: ${payload.experience} yrs.`,
            modal: 'jobApplyModal'
        };
    });

    bindForm('contactForm', async () => {
        const payload = {
            type: 'contact',
            name: val('contactName'),
            email: val('contactEmail'),
            phone: val('contactPhone'),
            message: val('contactMessage')
        };
        return {
            payload,
            success: 'Thanks for reaching out! We will get back to you shortly.',
            whatsapp: `Hi Oxiv HR, I'm ${payload.name} (${payload.phone}). ${payload.message}`
        };
    });
}

function val(id) {
    const node = document.getElementById(id);
    return node ? node.value.trim() : '';
}

function readFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({
            name: file.name,
            mimeType: file.type,
            data: String(reader.result).split(',')[1]
        });
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
}

function bindForm(id, build) {
    const form = document.getElementById(id);
    if (!form) return;

    form.addEventListener('submit', async e => {
        e.preventDefault();

        // Validate phone numbers before sending.
        for (const input of form.querySelectorAll('input[type="tel"]')) {
            if (input.required || input.value) {
                const phone = normalizePhone(input.value);
                if (!phone) {
                    input.setCustomValidity('Enter a valid 10-digit Indian mobile number.');
                    input.reportValidity();
                    return;
                }
                input.value = phone;
            }
        }
        if (!form.checkValidity()) {
            form.reportValidity();
            return;
        }

        const button = form.querySelector('button[type="submit"]');
        const label = button.textContent;
        button.disabled = true;
        button.textContent = 'Sending…';

        let job;
        try {
            job = await build(form);
            job.payload.website = form.querySelector('input[name="website"]')?.value || '';
            const result = await sendToBackend(job.payload);
            if (result.status !== 'success') throw new Error(result.message || 'Submission failed');
            showToast(job.success);
            form.reset();
            if (job.modal) closeModal(job.modal);
        } catch (err) {
            showToast(
                `${err.message && err.message !== 'Failed to fetch' ? err.message + ' ' : 'We could not send your details. '}Please send them to us on WhatsApp instead.`,
                job ? { label: 'Send on WhatsApp', href: whatsappLink(job.whatsapp) } : null,
                'error'
            );
        } finally {
            button.disabled = false;
            button.textContent = label;
        }
    });
}

async function sendToBackend(payload) {
    if (!API_URL) throw new Error('Online form is not configured.');
    // text/plain keeps this a "simple" request that Google Apps Script accepts without a CORS preflight.
    const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'submit', ...payload })
    });
    try {
        return await res.json();
    } catch (err) {
        throw new Error('Unexpected server response.');
    }
}

/* ----------------------------------------------------------- toasts -- */

function showToast(message, action, variant) {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = el('div', variant === 'error' ? 'toast toast-error' : 'toast');
    toast.setAttribute('role', variant === 'error' ? 'alert' : 'status');
    toast.append(el('span', '', message));
    if (action) {
        const link = el('a', 'toast-action', action.label);
        link.href = action.href;
        link.target = '_blank';
        link.rel = 'noopener';
        toast.append(link);
    }
    const close = el('button', 'toast-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', () => toast.remove());
    toast.append(close);
    container.append(toast);

    setTimeout(() => {
        toast.classList.add('toast-hide');
        setTimeout(() => toast.remove(), 300);
    }, action ? 15000 : 5000);
}
