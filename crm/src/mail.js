// Email through Resend (resend.com), an HTTPS email API that works on Cloudflare and Node.js.
// Set RESEND_API_KEY to switch it on; without it no email is sent.
import { HttpError } from './util.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const IST = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export const mailReady = (config) => Boolean(config.resendApiKey);

/** Parse the "send alerts to" setting into a clean list (max 5). Throws on an invalid address. */
export function parseRecipients(value) {
  const list = String(value || '').split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const e of list) if (!EMAIL_RE.test(e)) throw new HttpError(400, `"${e}" is not a valid email address`);
  if (list.length > 5) throw new HttpError(400, 'Add at most 5 email addresses for sign-in alerts');
  return [...new Set(list)];
}

export async function sendEmail(config, { to, subject, html, text }) {
  const res = await fetch(config.resendApiUrl || 'https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: config.mailFrom || 'Oxiv Workspace <onboarding@resend.dev>', to, subject, html, text }),
  });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json()).message || ''; } catch { /* not JSON */ }
    throw new Error(`Email was not sent (${res.status})${detail ? `: ${detail}` : ''}`);
  }
}

function layout(title, rows, footer) {
  const table = rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#5F6F80;white-space:nowrap">${esc(k)}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join('');
  return {
    html: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1B2733;max-width:560px">
      <h2 style="color:#003B64;margin:0 0 12px">${esc(title)}</h2><table style="border-collapse:collapse">${table}</table>
      <p style="color:#5F6F80;font-size:12px;margin-top:20px">${esc(footer)}</p></div>`,
    text: `${title}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${footer}`,
  };
}

/** Details of where a request came from, for alert emails. */
export function requestDetails(c) {
  const ua = String(c.request.headers.get('User-Agent') || 'Unknown').slice(0, 200);
  return [
    ['Time', `${IST.format(new Date())} IST`],
    ['IP address', c.ip],
    ...(c.where ? [['Location (approx.)', c.where]] : []),
    ['Device / browser', ua],
  ];
}

export function signInAlert(user, c) {
  return {
    subject: `Sign-in: ${user.name} (${user.role}) – Oxiv Workspace`,
    ...layout(`${user.name} signed in`, [['Name', user.name], ['Email', user.email], ['Role', user.role], ...requestDetails(c)],
      "If you don't recognise this sign-in, open Users in Oxiv Workspace and reset this person's password or deactivate the account."),
  };
}

export function lockoutAlert(user, c) {
  return {
    subject: `Account locked: ${user.email} – Oxiv Workspace`,
    ...layout(`${user.name}'s account was locked`, [['Name', user.name], ['Email', user.email], ['Reason', '5 wrong passwords in a row'], ...requestDetails(c)],
      'The account unlocks by itself after 15 minutes, or when an admin resets the password under Users. If this was not the account owner, someone may be guessing the password.'),
  };
}

export function testEmail(c) {
  return {
    subject: 'Test email – Oxiv Workspace',
    ...layout('Email is working', [['Sent by', c.user.name], ...requestDetails(c)],
      'You will get an email like this whenever someone signs in to Oxiv Workspace.'),
  };
}
