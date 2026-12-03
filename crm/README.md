# Oxiv Workspace – Recruitment & Sales System

A web app for Oxiv HR that runs the whole business in one place: hospital leads and deals, client agreements, job orders, candidates, interviews, placements, GST invoices, recruiter productivity and management reports.

It replaces the old `admin.html` portal, whose data lived in each person's browser and whose passwords were visible in the page source.

## What it does

| Area | Features |
|---|---|
| **Sales** | Lead and deal pipeline (drag-and-drop board), follow-up reminders, lost reasons, auto-creates the client account when a deal is won |
| **Clients** | Hospital/clinic accounts, contacts, agreement terms (fee %, fixed fee, replacement guarantee, payment terms, expiry), GSTIN and state |
| **Job orders** | Openings, qualification, experience, salary, shift, recruiters assigned, urgent flag, shown on the website job board if marked public |
| **Candidates** | Searchable database with council registration and validity, CTC, notice period, resume upload, duplicate-phone detection, CSV import/export, data-protection (DPDP) consent and erasure |
| **Pipeline** | Per-job board: Sourced → Screened → Submitted → Interview → Selected → Offered → Joined (or Rejected/Dropped with reason). Full stage history |
| **Interviews** | Scheduling, outcomes and client feedback (which move the pipeline automatically), one-click WhatsApp reminder |
| **Placements** | Placement fee calculated from the client agreement, guarantee-period tracking, auto-marks the job filled |
| **Invoices** | Choose per invoice: **GST tax invoice** (CGST+SGST within the state, IGST outside it, e.g. `OXIV/2026-27/0001`) or **regular invoice** with no GST and its own number series (e.g. `OXIV-INV/2026-27/0001`). Amount in words, print/save as PDF, payment tracking and overdue alerts |
| **Productivity** | Recruiters log daily calls; the team daily report adds candidates added, submissions and interviews automatically |
| **Reports** | Recruiter scorecard, funnel and source effectiveness, time to fill, sales win rates, top clients, lost reasons |
| **Security** | Individual logins, hashed passwords, lockout after 5 failed attempts, role permissions, audit log of every change |

### Roles

| Role | Can access |
|---|---|
| **Admin** | Everything, including users, settings, audit log and candidate erasure |
| **Sales** | Deals, clients, job orders; can view candidates, pipeline, invoices and reports |
| **Recruiter** | Candidates, job orders, pipeline, interviews, placements and their own call log; can view clients |
| **Finance** | Invoices and payments; can view clients, jobs, candidates, pipeline and reports |

## Run it on your computer

Needs **Node.js 22.13 or newer**.

```bash
cd crm
npm install
npm start
```

Open http://localhost:3000. On the very first start, an admin account is created and its temporary password is printed in the terminal. Sign in and change it under **My account**.

To explore with sample hospitals, candidates and invoices instead:

```bash
npm run seed:demo
npm start
```

The demo users (password `OxivDemo2026`) are `director@demo.oxivhr.com` (admin), `kavya@demo.oxivhr.com` and `rohan@demo.oxivhr.com` (recruiters), `anil@demo.oxivhr.com` (sales) and `meena@demo.oxivhr.com` (finance). Don't load demo data into the real database.

Run the tests with `npm test`.

## Put it online

GitHub Pages only hosts static websites, so this app needs a small server. The recommended option is a **DigitalOcean server in Bangalore** (Ubuntu 24.04, $6/month), with weekly backups switched on.

1. Create the server. Then, at your domain provider, add an **A record** named `app` that points to the server's IP address.
2. Open the server's console and run:
   ```bash
   curl -fsSLO https://raw.githubusercontent.com/udayk2111/oxiv/claude/cool-johnson-fy89ue/crm/deploy/setup.sh
   bash setup.sh app.oxivhr.com you@example.com
   ```
   This installs Node.js 22, Caddy (automatic HTTPS), the app as a service that starts on boot, a firewall, and a daily database backup. At the end it prints the address and the first admin password.
3. To install a newer version later, run `oxiv-update` on the server. It backs up the database first.

The data lives in `/var/lib/oxiv`, the settings in `/etc/oxiv/oxiv.env`, and `journalctl -u oxiv` shows the log.

Docker also works (`docker build -t oxiv-workspace .`, with a persistent volume at `/data`), but the Docker image hasn't been tested yet.

Whichever you use, **it must be served over HTTPS in production**, because login cookies are marked secure.

### Settings (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `HOST` | all interfaces | Set to `127.0.0.1` behind a reverse proxy |
| `DATA_DIR` | `crm/data` | Where the database and resumes are stored. **Must be on persistent storage** |
| `NODE_ENV` | – | Set to `production` online (secure cookies, trusts one reverse proxy) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | `admin@oxivhr.com` / random | Initial admin account, used only on the very first start |
| `PUBLIC_ORIGINS` | `https://oxivhr.com,https://www.oxivhr.com` | Websites allowed to send forms to the public API |
| `TRUST_PROXY` | `1` in production | Express trust-proxy setting, so lockouts use the real visitor IP |

After the first sign-in, open **Settings** to enter the company GSTIN, address, bank details and the number prefixes for GST and regular invoices. These are printed on invoices.

## Connect the website (oxivhr.com)

In the website's `app.js`, set:

```js
const CRM_API_BASE = 'https://app.oxivhr.com';
```

Then:

- The resume and job-apply forms create candidates, and a job application goes straight into that job's pipeline.
- The employer staffing forms create new leads in the sales pipeline.
- The job board shows live openings marked as public.
- The application tracker shows real status, looked up by phone number.

While `CRM_API_BASE` is empty, the website keeps working exactly as before. The Google Sheet webhook keeps working either way.

## Backups

Everything lives in `DATA_DIR`: the `oxiv.db` database and the `resumes/` folder.

```bash
npm run backup   # safe while the server is running; keeps the last 30 copies in crm/backups/
```

Schedule it daily, for example with cron: `15 2 * * * cd /opt/oxiv/crm && npm run backup`. Copy the backups and the `resumes/` folder off the server too.

## Moving over from the Google Sheet

1. In Google Sheets, use **File → Download → CSV**.
2. In the app, open **Candidates → Import CSV**. The `name` and `phone` columns are required. Common headers like `Full Name`, `Mobile`, `Experience` and `City` are recognised.
3. Once the team works in the new system, retire `admin.html`. Its passcode and recruiter passwords can be read by anyone from the page source.

## Not built yet (next phases)

- WhatsApp Business API, SMS and email sending (today: one-click WhatsApp links)
- Cloud telephony call logging (Exotel/Knowlarity)
- Naukri/Indeed job posting and automatic resume parsing
- Client portal and candidate self-service portal
- Payroll and attendance for contract staffing; Tally/Zoho Books export
- Two-factor login for admins
