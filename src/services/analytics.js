/* Every figure is counted from the records each time the page opens. Nothing is stored as a total. */
const { query, one } = require('../db'), { timezone } = require('../config'), format = require('../format');

const RANGES = { 30: 'Last 30 days', 90: 'Last 90 days', 365: 'Last year', all: 'All time' };
const RECURRING_DAYS = 90;
const since = range => range === 'all' ? '-infinity' : new Date(Date.now() - Number(range) * 864e5).toISOString();
const HOURS = to => `EXTRACT(epoch FROM (r.${to} - r.created_at)) / 3600`;
const median = (x, when) => `(percentile_cont(0.5) WITHIN GROUP (ORDER BY ${x}) FILTER (WHERE ${when}))::float`;

/** Counts of reports sent in the period, by where they stand now. */
const summary = (school, range) => one(`SELECT count(*)::int AS total,
    count(*) FILTER (WHERE status = 'pending')::int AS pending, count(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
    count(*) FILTER (WHERE status = 'resolved')::int AS resolved, count(*) FILTER (WHERE outcome = 'fixed')::int AS fixed,
    count(*) FILTER (WHERE status <> 'resolved' AND due_on::text < $3)::int AS overdue,
    ${median(HOURS('first_assigned_at'), 'r.first_assigned_at IS NOT NULL')} AS assign_hours,
    ${median(HOURS('resolved_at'), `r.outcome = 'fixed'`)} AS fix_hours
  FROM reports r WHERE school_id = $1 AND created_at >= $2`, [school, since(range), format.today()]);

const split = `count(*) FILTER (WHERE r.status <> 'resolved')::int AS open, count(*) FILTER (WHERE r.status = 'resolved')::int AS resolved, count(*)::int AS total`;
const byCategory = (school, range) => query(`SELECT c.name, ${split} FROM reports r JOIN categories c ON c.id = r.category_id WHERE r.school_id = $1 AND r.created_at >= $2 GROUP BY c.id, c.name ORDER BY total DESC, c.name`, [school, since(range)]);
const byPlace = (school, range) => query(`SELECT l.name, ${split} FROM reports r JOIN locations l ON l.id = r.location_id WHERE r.school_id = $1 AND r.created_at >= $2 GROUP BY l.id, l.name ORDER BY total DESC, l.name LIMIT 10`, [school, since(range)]);

/** Reported and resolved per week, or per month for long periods. Quiet weeks still show, as zero. */
async function overTime(school, range) {
  const unit = range === '30' || range === '90' ? 'week' : 'month';
  const local = c => `date_trunc('${unit}', ${c} AT TIME ZONE '${timezone}')`;
  const rows = await query(`WITH edge AS (SELECT GREATEST($2::timestamptz, (SELECT min(created_at) FROM reports WHERE school_id = $1)) AS first),
      steps AS (SELECT generate_series(${local('(SELECT first FROM edge)')}, ${local('now()')}, interval '1 ${unit}') AS step)
    SELECT to_char(step, 'YYYY-MM-DD') AS step,
      (SELECT count(*)::int FROM reports r WHERE r.school_id = $1 AND r.created_at >= $2 AND ${local('r.created_at')} = step) AS reported,
      (SELECT count(*)::int FROM reports r WHERE r.school_id = $1 AND r.resolved_at >= $2 AND ${local('r.resolved_at')} = step) AS resolved
    FROM steps ORDER BY step`, [school, since(range)]);
  return { unit, rows: rows.slice(-24) };
}

/** The same kind of problem in the same place again: a sign that the cause needs fixing, not only the symptom. */
const recurring = school => query(`SELECT l.name AS place, c.name AS category, l.id AS place_id, c.id AS category_id, count(*)::int AS times, max(r.created_at) AS latest
  FROM reports r JOIN locations l ON l.id = r.location_id JOIN categories c ON c.id = r.category_id
  WHERE r.school_id = $1 AND r.created_at >= $2 AND (r.outcome IS NULL OR r.outcome = 'fixed')
  GROUP BY l.id, c.id, l.name, c.name HAVING count(*) >= 2 ORDER BY times DESC, latest DESC LIMIT 10`, [school, since(RECURRING_DAYS)]);

const performance = (school, range) => query(`SELECT u.full_name AS name, u.active,
    count(r.id) FILTER (WHERE r.status <> 'resolved')::int AS open, count(r.id) FILTER (WHERE r.outcome = 'fixed')::int AS fixed,
    ${median(HOURS('resolved_at'), `r.outcome = 'fixed'`)} AS fix_hours,
    count(r.id) FILTER (WHERE EXISTS (SELECT 1 FROM report_events e WHERE e.report_id = r.id AND e.type = 'reopened'))::int AS reopened
  FROM users u LEFT JOIN reports r ON r.assignee_id = u.id AND r.created_at >= $2
  WHERE u.school_id = $1 AND (u.role = 'maintenance' OR r.id IS NOT NULL) GROUP BY u.id, u.full_name, u.active
  HAVING u.active OR count(r.id) > 0 ORDER BY fixed DESC, name`, [school, since(range)]);

/** What an administrator needs to notice first. */
const attention = school => one(`SELECT
    count(*) FILTER (WHERE status <> 'resolved' AND assignee_id IS NULL)::int AS unassigned,
    count(*) FILTER (WHERE status <> 'resolved' AND due_on::text < $2)::int AS overdue,
    count(*) FILTER (WHERE status = 'pending')::int AS pending, count(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
    count(*) FILTER (WHERE status = 'resolved')::int AS resolved, count(*)::int AS total,
    (EXTRACT(epoch FROM now() - max(created_at) FILTER (WHERE source = 'slip')) / 86400)::float AS slip_days
  FROM reports WHERE school_id = $1`, [school, format.today()]);

const everything = school => query(`SELECT r.number, r.title, r.description, l.code, l.name AS place, c.name AS category, r.status, r.outcome, r.priority, a.full_name AS assignee, r.source, r.due_on::text AS due_on,
    to_char(r.created_at AT TIME ZONE '${timezone}', 'YYYY-MM-DD HH24:MI') AS reported, to_char(r.first_assigned_at AT TIME ZONE '${timezone}', 'YYYY-MM-DD HH24:MI') AS assigned, to_char(r.resolved_at AT TIME ZONE '${timezone}', 'YYYY-MM-DD HH24:MI') AS resolved
  FROM reports r JOIN locations l ON l.id = r.location_id JOIN categories c ON c.id = r.category_id LEFT JOIN users a ON a.id = r.assignee_id WHERE r.school_id = $1 ORDER BY r.number`, [school]);

module.exports = { RANGES, RECURRING_DAYS, summary, byCategory, byPlace, overTime, recurring, performance, attention, everything };
