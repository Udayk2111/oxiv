'use strict';
// Dashboard KPIs and management reports
const express = require('express');
const A = require('../auth');
const { clean, today, addDays } = require('../util');

const monthStart = () => today().slice(0, 8) + '01';
const IST = "'+330 minutes'";

module.exports = function reportRoutes(db) {
  const r = express.Router();

  function range(q) {
    const d = clean({ from: q.from || monthStart(), to: q.to || today() }, { from: { type: 'date' }, to: { type: 'date' } });
    return [d.from, d.to];
  }

  r.get('/dashboard', A.requireUser, (req, res) => {
    const u = req.user;
    const t = today();
    const ms = monthStart();
    const one = (sql, ...p) => db.prepare(sql).get(...p);
    const out = { role: u.role, today: t };

    out.myTasksDue = one(`SELECT COUNT(*) AS n FROM activities WHERE user_id = ? AND done = 0 AND due_at IS NOT NULL AND due_at < ?`, u.id, addDays(t, 1)).n;

    if (A.can(u.role, 'jobs:read')) {
      out.openJobs = one("SELECT COUNT(*) AS n, COALESCE(SUM(openings),0) AS positions FROM jobs WHERE status = 'open'");
      out.urgentJobs = db.prepare(`SELECT j.id, j.title, cl.name AS client_name, j.openings,
        (SELECT COUNT(*) FROM applications a WHERE a.job_id = j.id AND a.stage IN ('submitted','interview','selected','offered','joined')) AS submitted
        FROM jobs j JOIN clients cl ON cl.id = j.client_id WHERE j.status = 'open' AND j.urgent = 1 ORDER BY j.created_at LIMIT 8`).all();
    }
    if (A.can(u.role, 'candidates:read')) {
      out.candidates = one(`SELECT COUNT(*) AS total, SUM(date(created_at, ${IST}) >= ?) AS this_month FROM candidates`, ms);
    }
    if (A.can(u.role, 'pipeline:read')) {
      out.interviewsToday = one("SELECT COUNT(*) AS n FROM interviews WHERE status = 'scheduled' AND scheduled_at >= ? AND scheduled_at < ?", t, addDays(t, 1)).n;
      out.interviewsTomorrow = one("SELECT COUNT(*) AS n FROM interviews WHERE status = 'scheduled' AND scheduled_at >= ? AND scheduled_at < ?", addDays(t, 1), addDays(t, 2)).n;
      out.joinsThisMonth = one("SELECT COUNT(*) AS n FROM placements WHERE status = 'joined' AND joining_date >= ?", ms).n;
      out.offersPending = one("SELECT COUNT(*) AS n FROM placements WHERE status = 'offered'").n;
      out.pipeline = db.prepare(`SELECT stage, COUNT(*) AS n FROM applications a JOIN jobs j ON j.id = a.job_id
        WHERE j.status IN ('open','on_hold') GROUP BY stage`).all();
      out.guaranteeRisk = db.prepare(`SELECT p.id, c.name AS candidate_name, cl.name AS client_name, p.joining_date, p.guarantee_until
        FROM placements p JOIN applications a ON a.id = p.application_id JOIN candidates c ON c.id = a.candidate_id
        JOIN jobs j ON j.id = a.job_id JOIN clients cl ON cl.id = j.client_id
        WHERE p.status = 'joined' AND p.guarantee_until >= ? ORDER BY p.guarantee_until LIMIT 10`).all(t);
      if (u.role === 'recruiter') {
        out.mine = one(`SELECT
          (SELECT COUNT(*) FROM applications WHERE recruiter_id = ? AND stage IN ('sourced','screened','submitted','interview','selected','offered')) AS active,
          (SELECT COUNT(*) FROM stage_history WHERE user_id = ? AND to_stage = 'submitted' AND date(created_at, ${IST}) >= ?) AS submissions,
          (SELECT COUNT(*) FROM placements p JOIN applications a ON a.id = p.application_id WHERE a.recruiter_id = ? AND p.status = 'joined' AND p.joining_date >= ?) AS joins`,
        u.id, u.id, ms, u.id, ms);
      }
    }
    if (A.can(u.role, 'deals:read')) {
      out.deals = db.prepare("SELECT stage, COUNT(*) AS n, COALESCE(SUM(value),0) AS value FROM deals GROUP BY stage").all();
      out.wonThisMonth = one("SELECT COUNT(*) AS n, COALESCE(SUM(value),0) AS value FROM deals WHERE stage = 'won' AND date(updated_at, '+330 minutes') >= ?", ms);
    }
    if (A.can(u.role, 'invoices:read')) {
      out.revenue = one(`SELECT
        COALESCE(SUM(CASE WHEN status IN ('sent','paid') AND issue_date >= ? THEN subtotal END),0) AS invoiced_month,
        COALESCE(SUM(CASE WHEN status = 'paid' AND paid_on >= ? THEN total END),0) AS collected_month,
        COALESCE(SUM(CASE WHEN status = 'sent' THEN total END),0) AS outstanding,
        COALESCE(SUM(CASE WHEN status = 'sent' AND due_date < ? THEN total END),0) AS overdue
        FROM invoices`, ms, ms, t);
      out.uninvoiced = one(`SELECT COUNT(*) AS n, COALESCE(SUM(fee_amount),0) AS value FROM placements p
        WHERE p.status = 'joined' AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.placement_id = p.id AND i.status != 'cancelled')`);
    }
    res.json(out);
  });

  // Recruiter scorecard
  r.get('/reports/recruiters', A.requirePerm('reports:read'), (req, res) => {
    const [from, to] = range(req.query);
    res.json({ from, to, rows: db.prepare(`
      SELECT u.id, u.name,
        (SELECT COALESCE(SUM(calls_made),0) FROM call_logs WHERE user_id = u.id AND log_date BETWEEN ?1 AND ?2) AS calls,
        (SELECT COALESCE(SUM(connected),0) FROM call_logs WHERE user_id = u.id AND log_date BETWEEN ?1 AND ?2) AS connected,
        (SELECT COUNT(*) FROM candidates WHERE owner_id = u.id AND date(created_at, ${IST}) BETWEEN ?1 AND ?2) AS sourced,
        (SELECT COUNT(*) FROM stage_history WHERE user_id = u.id AND to_stage = 'submitted' AND date(created_at, ${IST}) BETWEEN ?1 AND ?2) AS submissions,
        (SELECT COUNT(*) FROM interviews WHERE created_by = u.id AND date(scheduled_at) BETWEEN ?1 AND ?2) AS interviews,
        (SELECT COUNT(*) FROM stage_history WHERE user_id = u.id AND to_stage = 'selected' AND date(created_at, ${IST}) BETWEEN ?1 AND ?2) AS selections,
        (SELECT COUNT(*) FROM placements p JOIN applications a ON a.id = p.application_id
          WHERE a.recruiter_id = u.id AND p.status = 'joined' AND p.joining_date BETWEEN ?1 AND ?2) AS joins,
        (SELECT COALESCE(SUM(p.fee_amount),0) FROM placements p JOIN applications a ON a.id = p.application_id
          WHERE a.recruiter_id = u.id AND p.status = 'joined' AND p.joining_date BETWEEN ?1 AND ?2) AS revenue
      FROM users u WHERE u.active = 1 AND u.role IN ('recruiter','admin') ORDER BY revenue DESC, joins DESC, u.name`).all(from, to) });
  });

  // Stage-to-stage funnel for applications that moved during the period
  r.get('/reports/funnel', A.requirePerm('reports:read'), (req, res) => {
    const [from, to] = range(req.query);
    const rows = db.prepare(`SELECT to_stage AS stage, COUNT(DISTINCT application_id) AS n FROM stage_history
      WHERE date(created_at, ${IST}) BETWEEN ? AND ? GROUP BY to_stage`).all(from, to);
    const sources = db.prepare(`SELECT COALESCE(c.source, 'Unknown') AS source, COUNT(*) AS candidates,
        SUM(c.status = 'placed') AS placed
      FROM candidates c WHERE date(c.created_at, ${IST}) BETWEEN ? AND ? GROUP BY 1 ORDER BY candidates DESC`).all(from, to);
    const timeToFill = db.prepare(`SELECT ROUND(AVG(julianday(p.joining_date) - julianday(j.created_at)), 1) AS days
      FROM placements p JOIN applications a ON a.id = p.application_id JOIN jobs j ON j.id = a.job_id
      WHERE p.status = 'joined' AND p.joining_date BETWEEN ? AND ?`).get(from, to).days;
    res.json({ from, to, rows, sources, timeToFill });
  });

  // Sales performance and client revenue
  r.get('/reports/sales', A.requirePerm('reports:read'), (req, res) => {
    const [from, to] = range(req.query);
    const people = db.prepare(`
      SELECT u.id, u.name,
        (SELECT COUNT(*) FROM deals WHERE owner_id = u.id AND date(created_at, ${IST}) BETWEEN ?1 AND ?2) AS new_deals,
        (SELECT COUNT(*) FROM deals WHERE owner_id = u.id AND stage = 'won' AND date(updated_at, ${IST}) BETWEEN ?1 AND ?2) AS won,
        (SELECT COALESCE(SUM(value),0) FROM deals WHERE owner_id = u.id AND stage = 'won' AND date(updated_at, ${IST}) BETWEEN ?1 AND ?2) AS won_value,
        (SELECT COUNT(*) FROM deals WHERE owner_id = u.id AND stage = 'lost' AND date(updated_at, ${IST}) BETWEEN ?1 AND ?2) AS lost,
        (SELECT COALESCE(SUM(value),0) FROM deals WHERE owner_id = u.id AND stage NOT IN ('won','lost')) AS open_pipeline
      FROM users u WHERE u.active = 1 AND u.role IN ('sales','admin') ORDER BY won_value DESC, u.name`).all(from, to);
    const clients = db.prepare(`
      SELECT c.id, c.name,
        (SELECT COUNT(*) FROM placements p JOIN applications a ON a.id = p.application_id JOIN jobs j ON j.id = a.job_id
          WHERE j.client_id = c.id AND p.status = 'joined' AND p.joining_date BETWEEN ?1 AND ?2) AS joins,
        (SELECT COALESCE(SUM(subtotal),0) FROM invoices i WHERE i.client_id = c.id AND i.status IN ('sent','paid') AND i.issue_date BETWEEN ?1 AND ?2) AS invoiced,
        (SELECT COALESCE(SUM(total),0) FROM invoices i WHERE i.client_id = c.id AND i.status = 'sent') AS outstanding
      FROM clients c ORDER BY invoiced DESC, joins DESC LIMIT 50`).all(from, to);
    const lostReasons = db.prepare(`SELECT COALESCE(lost_reason,'—') AS reason, COUNT(*) AS n FROM deals
      WHERE stage = 'lost' AND date(updated_at, ${IST}) BETWEEN ? AND ? GROUP BY 1 ORDER BY n DESC`).all(from, to);
    res.json({ from, to, people, clients, lostReasons });
  });

  return r;
};
