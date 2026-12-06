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
| **Security** | Individual logins, hashed passwords, lockout after 5 failed attempts, email alert on every sign-in, role permissions, audit log of every change |

### Roles

| Role | Can access |
|---|---|
| **Admin** | Everything, including users, settings, audit log and candidate erasure |
| **Sales** | Deals, clients, job orders; can view candidates, pipeline, invoices and reports |
| **Recruiter** | Candidates, job orders, pipeline, interviews, placements and their own call log; can view clients |
| **Finance** | Invoices and payments; can view clients, jobs, candidates, pipeline and reports |

## Run it on your computer

Needs **Node.js 22.13 or newer**. There is nothing to install: the app has no third-party packages.

```bash
cd crm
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

## Put it online with Cloudflare Pages (free, recommended)

This works the same way as the website: the code stays in GitHub, Cloudflare publishes it, and every push updates the app. The data is kept in **Cloudflare D1**, a free database.

**1. Create the database.** In the Cloudflare dashboard, open **Storage & databases → D1 SQL database → Create database**. Name it `oxiv-workspace` and, under location, choose **Asia-Pacific**.

**2. Create the Pages project.** Open **Workers & Pages → Create → Pages → Connect to Git**, pick the `udayk2111/oxiv` repository, and fill in:

| Setting | Value |
|---|---|
| Project name | `oxiv-workspace` |
| Production branch | the branch with this app (`claude/cool-johnson-fy89ue`, or `main` once it is merged) |
| Framework preset | None |
| Build command | *(leave empty)* |
| Build output directory | `public` |
| Root directory (under *Advanced*) | `crm` |
| Environment variables | `ADMIN_EMAIL` = your email, `ADMIN_PASSWORD` = a strong password (click **Encrypt**) |

Click **Save and Deploy**.

**3. Connect the database.** In the project, open **Settings → Bindings → Add → D1 database**. Set the variable name to `DB` and choose `oxiv-workspace`. Then open **Deployments**, and on the latest deployment choose **⋯ → Retry deployment** so the setting takes effect.

**4. Add your address (app.oxivhr.com).** In the project, open **Custom domains → Set up a custom domain**, enter `app.oxivhr.com` and continue. Cloudflare then shows one DNS record to add:

- **If oxivhr.com is already in your Cloudflare account**, it adds the record for you.
- **If oxivhr.com is managed somewhere else** (GoDaddy, Hostinger, Google…), log in there and add a **CNAME** record: name `app`, value `oxiv-workspace.pages.dev` (the address Cloudflare shows). Leave all other records alone.

Within a few minutes to an hour, the domain shows **Active** and HTTPS works.

A sub-address is the safe choice because your company email (@oxivhr.com) runs on the main domain. To use the bare `oxivhr.com` instead, the whole domain must be moved to Cloudflare (**Add a domain**, then change the nameservers at your registrar). Before switching, check that Cloudflare copied the **MX** and **TXT** records, or company email will stop.

**5. Sign in** at https://app.oxivhr.com with `ADMIN_EMAIL` and `ADMIN_PASSWORD`, then change the password under **My account**. That variable is only used while there are no users, so you can delete it afterwards. Open **Settings** in the app to enter the company GSTIN, address, bank details and invoice prefixes.

Good to know:

- **Free plan limits:** 100,000 API requests a day, and D1 allows 5 GB of data, 5 million rows read and 100,000 rows written a day. That is far more than a recruitment team uses.
- **Resumes** are stored in the D1 database (up to 8 MB each). If you later add an **R2** bucket bound as `RESUMES`, new resumes go there instead.
- **Backups:** D1 can restore the database to any minute in the last 7 days (**Time Travel**, 30 days on the paid plan). For a copy you keep yourself, run `npx wrangler d1 export oxiv-workspace --remote --output oxiv-backup.sql`.
- **Data location:** D1 stores data in the region you choose (Asia-Pacific), not necessarily in India. Check that this fits your client agreements and the DPDP Act.
- **Preview deployments:** pushes to other branches create preview copies. They have no database unless you also bind `DB` for *Preview*; you can switch them off under **Settings → Builds → Branch control**.
- Don't add a `wrangler.toml` file to the project: it would replace the settings made in the dashboard.

To try the Cloudflare version on your computer, run `npm run cf:dev` (downloads Cloudflare's `wrangler` tool) and open http://localhost:8788.

## Email alerts for every sign-in

The app can email you each time someone signs in (who, when, device and approximate location), and when an account is locked after 5 wrong passwords. It sends email through **Resend** (resend.com), which is free for up to 3,000 emails a month (100 a day).

1. Sign up at **resend.com** using the email address that should receive the alerts.
2. In Resend, open **API Keys → Create API key**, give it *Sending access*, and copy the key (it starts with `re_`).
3. In Cloudflare, open the Pages project → **Settings → Variables and secrets → Add**. Name it `RESEND_API_KEY`, paste the key, choose **Secret** (encrypted), and save. Then **Deployments → ⋯ → Retry deployment**.
4. In the app, open **Settings → Edit settings**, enter your email under **Send sign-in alerts to**, save, and click **Send test email**.

Until you verify a domain, Resend only delivers to the address you signed up with. To send alerts to other people too, add `oxivhr.com` under **Domains** in Resend and add the DNS records it shows (they sit on their own sub-names, so your existing company email is not affected). Then add the variable `MAIL_FROM` = `Oxiv Workspace <alerts@oxivhr.com>` and redeploy.

On your own server, add `RESEND_API_KEY=...` (and optionally `MAIL_FROM=...`) to `/etc/oxiv/oxiv.env` and run `systemctl restart oxiv`.

## Or run it on your own server

The same code also runs on any server with Node.js. For example, a **DigitalOcean server in Bangalore** (Ubuntu 24.04, $6/month), which keeps the data in India:

1. Create the server. Then, at your domain provider, add an **A record** named `app` that points to the server's IP address.
2. Open the server's console and run:
   ```bash
   curl -fsSLO https://raw.githubusercontent.com/udayk2111/oxiv/claude/cool-johnson-fy89ue/crm/deploy/setup.sh
   bash setup.sh app.oxivhr.com you@example.com
   ```
   This installs Node.js 22, Caddy (automatic HTTPS), the app as a service that starts on boot, a firewall, and a daily database backup. At the end it prints the address and the first admin password.
3. To install a newer version later, run `oxiv-update` on the server. It backs up the database first.

The data lives in `/var/lib/oxiv`, the settings in `/etc/oxiv/oxiv.env`, and `journalctl -u oxiv` shows the log. Docker also works (`docker build -t oxiv-workspace .`, with a persistent volume at `/data`), but the Docker image hasn't been tested yet. On a server, the app must be served over HTTPS, because login cookies are marked secure.

### Settings (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | `admin@oxivhr.com` / random (Node) | First admin account, used only while there are no users. On Cloudflare both are required |
| `PUBLIC_ORIGINS` | `https://oxiv.in`, `https://www.oxiv.in`, `https://oxivhr.com`, `https://www.oxivhr.com` | Websites allowed to send forms to the public API (comma-separated) |
| `RESEND_API_KEY` | – | Switches on sign-in alert emails (see *Email alerts*). Keep it secret |
| `MAIL_FROM` | `Oxiv Workspace <onboarding@resend.dev>` | Sender address for emails; use your own domain once it is verified in Resend |
| `PASSWORD_ITERATIONS` | 20,000 on Cloudflare, 100,000 on Node | Password hashing strength (PBKDF2). Cloudflare's free plan limits processing time per request, which is why its default is lower |
| `PORT` | `3000` | Node only: port to listen on |
| `HOST` | all interfaces | Node only: set to `127.0.0.1` behind a reverse proxy |
| `DATA_DIR` | `crm/data` | Node only: where the database and resumes are stored. **Must be on persistent storage** |
| `NODE_ENV` | – | Node only: set to `production` online (secure cookies, trusts one reverse proxy) |
| `TRUST_PROXY` | `1` in production | Node only: number of reverse proxies in front of the app, so lockouts use the real visitor IP |

## Connect the website

The website (oxiv.in) can feed this app. In the website's `app.js`, set the app's address:

```js
const CRM_API_BASE = 'https://app.oxivhr.com';
```

Then:

- The resume and job-apply forms create candidates, and a job application goes straight into that job's pipeline.
- The employer staffing forms create new leads in the sales pipeline.
- The job board shows live openings marked as public.
- The application tracker shows real status, looked up by phone number.

While `CRM_API_BASE` is empty, the website keeps working exactly as before. The Google Sheet webhook keeps working either way. If the website is on a domain not in `PUBLIC_ORIGINS`, add it there.

## Backups on your own server

Everything lives in `DATA_DIR`: the `oxiv.db` database and the `resumes/` folder.

```bash
npm run backup   # safe while the server is running; keeps the last 30 copies in crm/backups/
```

The setup script schedules this daily. Copy the backups and the `resumes/` folder off the server too. (On Cloudflare, see *Backups* above.)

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
