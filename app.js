/* ==========================================================================
   Oxiv HR - Public website script
   ========================================================================== */

const CONFIG = window.OXIV_CONFIG || {};
const API_URL = CONFIG.API_URL || '';
const WHATSAPP_NUMBER = CONFIG.WHATSAPP_NUMBER || '918985348506';
const MAX_RESUME_MB = 5;

// Shown if the live job list from the Google Sheet ("Jobs" tab) can't be loaded.
const FALLBACK_JOBS = [
    { title: 'Resident Medical Officer (RMO)', category: 'doctors', hospital: 'Tertiary Care Hospital', location: 'Jubilee Hills, Hyderabad', experience: '1 - 4 Years', salary: '₹65,000 - ₹90,000 / month', shifts: 'Day / Night Rotation', qualification: 'MBBS with Medical Council Registration', urgent: true },
    { title: 'ICU Staff Nurse', category: 'nursing', hospital: 'Multi-specialty Hospital', location: 'Gachibowli, Hyderabad', experience: '2 - 5 Years', salary: '₹30,000 - ₹45,000 / month', shifts: 'Oxiv Managed Payroll', qualification: 'B.Sc Nursing / GNM with Nursing Council Registration', urgent: true },
    { title: 'BDS Resident Dental Surgeon', category: 'dental', hospital: 'Multi-chair Dental Clinic', location: 'Gachibowli, Hyderabad', experience: '1 - 4 Years', salary: '₹40,000 - ₹60,000 / month', shifts: 'Clinic OPD Hours', qualification: 'BDS with State Dental Council Registration', urgent: true },
    { title: 'MDS Endodontist', category: 'dental', hospital: 'Specialty Dental Centre', location: 'Jubilee Hills, Hyderabad', experience: '3 - 8 Years', salary: '₹75,000 - ₹1,20,000 / month', shifts: 'Consultation Hours', qualification: 'MDS Endodontics / Conservative Dentistry', urgent: false },
    { title: 'CT / MRI Technologist', category: 'technicians', hospital: 'Super-specialty Hospital', location: 'Gachibowli, Hyderabad', experience: '2 - 6 Years', salary: '₹35,000 - ₹50,000 / month', shifts: 'General Shift', qualification: 'B.Sc Radiography & Imaging Technology', urgent: false },
    { title: 'Chairside Dental Assistant', category: 'dental', hospital: 'Dental Clinic Chain', location: 'Madhapur, Hyderabad', experience: '1 - 3 Years', salary: '₹22,000 - ₹32,000 / month', shifts: 'Oxiv Managed Payroll', qualification: 'Diploma in Dental Hygiene / Assisting', urgent: false }
];

let jobs = FALLBACK_JOBS;
let activeCategory = 'all';
let lastFocused = null;

document.addEventListener('DOMContentLoaded', () => {
    initHeader();
    initReveal();
    initApplyTabs();
    initJobFilters();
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

function val(id) {
    const node = document.getElementById(id);
    return node ? node.value.trim() : '';
}

/* ----------------------------------------------------------- header -- */

function initHeader() {
    const header = document.getElementById('siteHeader');
    const toggle = document.getElementById('menuToggle');
    const nav = document.getElementById('mainNav');

    const onScroll = () => header?.classList.toggle('scrolled', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    const closeMenu = () => {
        nav?.classList.remove('open');
        toggle?.setAttribute('aria-expanded', 'false');
        toggle?.setAttribute('aria-label', 'Open menu');
    };
    toggle?.addEventListener('click', () => {
        const open = nav.classList.toggle('open');
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    });
    nav?.addEventListener('click', e => { if (e.target.closest('a')) closeMenu(); });

    // Highlight the nav link for the section on screen.
    const links = [...document.querySelectorAll('.main-nav > a[href^="#"]')];
    const sections = links.map(a => document.querySelector(a.getAttribute('href'))).filter(Boolean);
    if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    links.forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + entry.target.id));
                }
            });
        }, { rootMargin: '-45% 0px -50% 0px' });
        sections.forEach(s => io.observe(s));
    }
}

function initReveal() {
    const items = document.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window)) {
        items.forEach(i => i.classList.add('in'));
        return;
    }
    const io = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('in');
                io.unobserve(entry.target);
            }
        });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    items.forEach(i => io.observe(i));
}

/* ------------------------------------------------------- apply tabs -- */

function setApplyTab(tab) {
    ['candidate', 'employer'].forEach(name => {
        const btn = document.getElementById(`tab-${name}`);
        const panel = document.getElementById(`panel-${name}`);
        const on = name === tab;
        btn?.classList.toggle('active', on);
        btn?.setAttribute('aria-selected', String(on));
        if (panel) panel.hidden = !on;
    });
}

function initApplyTabs() {
    document.addEventListener('click', e => {
        const trigger = e.target.closest('[data-apply-tab]');
        if (!trigger) return;
        setApplyTab(trigger.dataset.applyTab);
        if (trigger.tagName === 'A') {
            e.preventDefault();
            // On small screens jump straight to the form switcher; on desktop show the section heading too.
            const target = window.innerWidth < 900 ? document.querySelector('.apply-switch') : document.getElementById('apply');
            target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            history.replaceState(null, '', '#apply');
            // Focus the first field once scrolling has settled (not on touch, to avoid the keyboard jumping up).
            if (window.matchMedia('(hover: hover)').matches) {
                setTimeout(() => {
                    document.querySelector(`#panel-${trigger.dataset.applyTab} input:not(.hp-field):not([type="radio"])`)?.focus({ preventScroll: true });
                }, 600);
            }
        }
    });

    // Arrow-key support for the tab switcher.
    document.querySelector('.apply-switch')?.addEventListener('keydown', e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const next = document.getElementById('tab-candidate').classList.contains('active') ? 'employer' : 'candidate';
        setApplyTab(next);
        document.getElementById(`tab-${next}`).focus();
    });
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
    const list = jobs.filter(job => activeCategory === 'all' || job.category === activeCategory);
    grid.replaceChildren();

    if (!list.length) {
        const empty = el('div', 'jobs-empty');
        empty.append(el('h3', '', 'No openings in this category right now'), el('p', '', 'New requirements come in every week. Share your details and we will call you.'));
        const link = el('a', 'btn btn-primary', 'Send my details');
        link.href = '#apply';
        link.dataset.applyTab = 'candidate';
        empty.append(link);
        grid.append(empty);
        return;
    }

    list.forEach(job => {
        const card = el('article', 'job-card');

        const top = el('div', 'job-top');
        top.append(el('h3', 'job-title', job.title), el('span', job.urgent ? 'job-badge' : 'job-badge job-badge-muted', job.urgent ? 'Urgent' : 'Full time'));

        const meta = el('div', 'job-meta');
        if (job.hospital) meta.append(el('span', '', `🏥 ${job.hospital}`));
        if (job.location) meta.append(el('span', '', `📍 ${job.location}`));

        const details = el('div', 'job-details');
        [['Experience', job.experience], ['Qualification', job.qualification], ['Shift', job.shifts]].forEach(([label, value]) => {
            if (!value) return;
            const row = el('div');
            row.append(el('strong', '', `${label}: `), document.createTextNode(value));
            details.append(row);
        });

        const footer = el('div', 'job-footer');
        const apply = el('button', 'btn btn-primary btn-sm', 'Apply');
        apply.type = 'button';
        apply.addEventListener('click', () => openJobApply(job));
        footer.append(el('span', 'job-salary', job.salary || ''), apply);

        card.append(top, meta, details, footer);
        grid.append(card);
    });
}

function initJobFilters() {
    const buttons = document.querySelectorAll('#jobFilters button');
    buttons.forEach(btn => btn.addEventListener('click', () => {
        buttons.forEach(b => {
            b.classList.toggle('active', b === btn);
            b.setAttribute('aria-pressed', String(b === btn));
        });
        activeCategory = btn.dataset.category;
        renderJobs();
    }));
}

/* ----------------------------------------------------------- modals -- */

function initModals() {
    document.addEventListener('click', e => {
        if (e.target.closest('[data-close-modal]')) {
            closeModal(e.target.closest('.modal').id);
        } else if (e.target.classList.contains('modal')) {
            closeModal(e.target.id);
        }
    });
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        const open = document.querySelector('.modal:not(.hidden)');
        if (open) closeModal(open.id);
    });
}

function openModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    lastFocused = document.activeElement;
    modal.classList.remove('hidden');
    document.body.classList.add('modal-open');
    modal.querySelector('input:not(.hp-field), button')?.focus();
}

function closeModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.classList.add('hidden');
    document.body.classList.remove('modal-open');
    lastFocused?.focus?.({ preventScroll: true });
}

function openJobApply(job) {
    const form = document.getElementById('quickJobApplyForm');
    form.dataset.jobTitle = job.title;
    form.dataset.jobPlace = [job.hospital, job.location].filter(Boolean).join(', ');
    document.getElementById('jobApplyTitle').textContent = job.title;
    document.getElementById('jobApplySubtitle').textContent = form.dataset.jobPlace;
    clearErrors(form);
    openModal('jobApplyModal');
}

function showSuccess(text) {
    document.getElementById('successText').textContent = text;
    openModal('successModal');
}

/* ------------------------------------------------------- validation -- */

function fieldOf(input) {
    return input.closest('.field');
}

function setError(input, message) {
    const field = fieldOf(input);
    if (!field) return;
    field.classList.add('invalid');
    let msg = field.querySelector('.field-error');
    if (!msg) {
        msg = el('span', 'field-error');
        msg.id = `${input.id}-error`;
        msg.setAttribute('role', 'alert');
        field.append(msg);
    }
    msg.textContent = message;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', msg.id);
}

function clearError(input) {
    const field = fieldOf(input);
    if (!field) return;
    field.classList.remove('invalid');
    field.querySelector('.field-error')?.remove();
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
}

function clearErrors(form) {
    form.querySelectorAll('input, select, textarea').forEach(clearError);
}

function validate(form) {
    let first = null;
    form.querySelectorAll('input:not(.hp-field):not([type="radio"]), select, textarea').forEach(input => {
        clearError(input);
        const value = input.value.trim();
        let message = '';

        if (input.required && !value) {
            message = input.tagName === 'SELECT' ? 'Please choose an option.' : 'This field is required.';
        } else if (input.type === 'tel' && value) {
            const phone = normalizePhone(value);
            if (!phone) message = 'Enter a valid 10-digit mobile number.';
            else input.value = phone;
        } else if (input.type === 'email' && value && !input.checkValidity()) {
            message = 'Enter a valid email address.';
        } else if (input.type === 'number' && value && !input.checkValidity()) {
            message = `Enter a number between ${input.min || 0} and ${input.max || 'max'}.`;
        } else if (input.type === 'file' && input.files[0] && input.files[0].size > MAX_RESUME_MB * 1024 * 1024) {
            message = `Resume must be smaller than ${MAX_RESUME_MB} MB.`;
        }

        if (message) {
            setError(input, message);
            if (!first) first = input;
        }
    });

    if (first) {
        const details = first.closest('details');
        if (details) details.open = true;
        first.focus();
        return false;
    }
    return true;
}

/* ------------------------------------------------------------ forms -- */

function initForms() {
    // Clear an error as soon as the user fixes the field.
    document.addEventListener('input', e => {
        if (e.target.matches('input, select, textarea') && fieldOf(e.target)?.classList.contains('invalid')) clearError(e.target);
    });
    document.addEventListener('change', e => {
        if (e.target.matches('select') && fieldOf(e.target)?.classList.contains('invalid')) clearError(e.target);
    });

    const resume = document.getElementById('candResume');
    const resumeText = document.getElementById('candResumeText');
    resume?.addEventListener('change', () => {
        const file = resume.files[0];
        const drop = resume.parentElement.querySelector('.file-drop');
        clearError(resume);
        if (!file) {
            resumeText.textContent = 'Tap to upload your resume';
            drop.classList.remove('has-file');
            return;
        }
        if (file.size > MAX_RESUME_MB * 1024 * 1024) {
            setError(resume, `Resume must be smaller than ${MAX_RESUME_MB} MB.`);
            resume.value = '';
            return;
        }
        resumeText.textContent = `${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)`;
        drop.classList.add('has-file');
    });

    bindForm('candidateForm', async () => {
        const payload = {
            type: 'candidate',
            name: val('candName'),
            phone: val('candPhone'),
            email: val('candEmail'),
            specialty: val('candRole'),
            experience: val('candExperience'),
            location: val('candCity'),
            councilReg: val('candCouncilReg'),
            bio: val('candBio'),
            source: 'Website - Apply form'
        };
        if (resume?.files[0]) payload.resume = await readFile(resume.files[0]);
        return {
            payload,
            success: `Thanks, ${payload.name.split(' ')[0]}! A recruiter will call you on ${payload.phone} within 24-48 hours.`,
            whatsapp: `Hi Oxiv HR, I'm looking for a job. Name: ${payload.name}, Phone: ${payload.phone}, Role: ${payload.specialty}, Experience: ${payload.experience} yrs, City: ${payload.location}.`,
            after: () => {
                resumeText.textContent = 'Tap to upload your resume';
                resume.parentElement.querySelector('.file-drop').classList.remove('has-file');
            }
        };
    });

    bindForm('employerForm', async form => {
        const payload = {
            type: 'employer',
            placementType: form.querySelector('input[name="empModel"]:checked')?.value || 'Permanent Placement',
            hospitalName: val('empFacility'),
            contactPerson: val('empContact'),
            phone: val('empPhone'),
            email: val('empEmail'),
            roleRequired: val('empRole'),
            count: val('empCount'),
            notes: val('empNotes')
        };
        return {
            payload,
            success: `Thank you! We've received your request for ${payload.count} × ${payload.roleRequired}. Our account manager will call you shortly.`,
            whatsapp: `Hi Oxiv HR, staffing request from ${payload.hospitalName} (${payload.contactPerson}, ${payload.phone}): ${payload.count} x ${payload.roleRequired}, ${payload.placementType}. ${payload.notes}`
        };
    });

    bindForm('quickJobApplyForm', async form => {
        const title = form.dataset.jobTitle || '';
        const payload = {
            type: 'candidate',
            name: val('applyName'),
            phone: val('applyPhone'),
            specialty: title,
            experience: val('applyExp'),
            location: '',
            bio: `Quick apply: ${title} - ${form.dataset.jobPlace || ''}`,
            source: 'Website - Quick Apply'
        };
        return {
            payload,
            success: `Your application for ${title} has been sent. We'll call you soon.`,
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
            success: 'Thanks for your message. We will get back to you shortly.',
            whatsapp: `Hi Oxiv HR, I'm ${payload.name} (${payload.phone}). ${payload.message}`
        };
    });

    // Digital marketing page: "Enquire" links on service cards pre-tick that service.
    document.addEventListener('click', e => {
        const link = e.target.closest('[data-service]');
        if (!link) return;
        document.querySelectorAll('input[name="mkService"]').forEach(box => {
            if (box.value === link.dataset.service) box.checked = true;
        });
    });

    bindForm('marketingForm', async form => {
        const services = [...form.querySelectorAll('input[name="mkService"]:checked')].map(box => box.value);
        const business = val('mkBusiness');
        const serviceText = services.length ? services.join(', ') : 'Not sure yet';
        const notes = val('mkMessage');
        const payload = {
            type: 'contact',
            name: val('mkName'),
            phone: val('mkPhone'),
            email: val('mkEmail'),
            message: `[Digital marketing enquiry] Business: ${business} | Services: ${serviceText}${notes ? ` | Notes: ${notes}` : ''}`
        };
        return {
            payload,
            success: `Thanks, ${payload.name.split(' ')[0]}! We'll call you on ${payload.phone} within one working day to plan your free consultation.`,
            whatsapp: `Hi Oxiv, I'm ${payload.name} from ${business} (${payload.phone}). I'm interested in digital marketing: ${serviceText}. ${notes}`
        };
    });
}

function readFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ name: file.name, mimeType: file.type, data: String(reader.result).split(',')[1] });
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
}

function bindForm(id, build) {
    const form = document.getElementById(id);
    if (!form) return;

    form.addEventListener('submit', async e => {
        e.preventDefault();
        if (!validate(form)) return;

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
            form.reset();
            job.after?.();
            if (job.modal) closeModal(job.modal);
            showSuccess(job.success);
        } catch (err) {
            const reason = err.message && err.message !== 'Failed to fetch' && !/NetworkError|Load failed/.test(err.message) ? `${err.message} ` : 'We could not send your details. ';
            showToast(`${reason}You can send them to us on WhatsApp instead.`, job ? { label: 'Send on WhatsApp', href: whatsappLink(job.whatsapp) } : null, 'error');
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
    const text = await res.text();
    try {
        return JSON.parse(text);
    } catch (err) {
        // Usually means the Apps Script deployment is outdated or not authorised; log it to help diagnose.
        console.error('Form backend returned a non-JSON reply:', res.status, text.slice(0, 500));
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
