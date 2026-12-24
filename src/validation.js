/* The rules for every form, in one place. */
const { z } = require('zod');

const text = (label, min, max) => z.string({ error: `Enter ${label}.` }).trim()
  .min(min, min > 1 ? `Enter ${label} (at least ${min} characters).` : `Enter ${label}.`).max(max, `Keep ${label} under ${max} characters.`);
const optional = max => z.string().trim().max(max, `Keep this under ${max} characters.`).default('');
const id = label => z.coerce.number({ error: `Choose ${label}.` }).int().positive(`Choose ${label}.`);
const code = label => text(label, 2, 20).toUpperCase().regex(/^[A-Z0-9-]+$/, `Use only letters, numbers and dashes in ${label}.`);
const password = z.string({ error: 'Enter a password.' }).min(8, 'Use at least 8 characters.').max(100, 'Keep the password under 100 characters.');
const username = z.string({ error: 'Enter a username.' }).trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/, 'Use 3 to 40 letters, numbers, dots or dashes.');
const date = z.string().trim().default('').refine(v => v === '' || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v)), 'Enter a real date.');

const ROLES = { student: 'Student', teacher: 'Teacher', maintenance: 'Maintenance', admin: 'Administrator' };
const PLACES = { classroom: 'Classroom', laboratory: 'Laboratory', library: 'Library', washroom: 'Washroom', dormitory: 'Dormitory', dining: 'Dining hall', office: 'Office', grounds: 'Grounds', other: 'Other' };
const STATUSES = { pending: 'Pending', in_progress: 'In progress', resolved: 'Resolved' };
const PRIORITIES = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' };
const OUTCOMES = { fixed: 'Fixed', duplicate: 'Already reported', not_an_issue: 'Not an issue' };
const oneOf = (options, label) => z.enum(Object.keys(options), { error: `Choose ${label}.` });

const forms = {
  signIn: z.object({ code: code('the school code'), username: text('your username', 1, 60).toLowerCase(), password: text('your password', 1, 100), own_device: z.string().optional() }),
  setup: z.object({ setup_code: text('the setup code', 1, 200), school: text('the school name', 3, 120), county: optional(60), code: code('a school code'), full_name: text('your name', 2, 100), username, password }),
  password: z.object({ current: text('your current password', 1, 100), password, again: z.string().default('') }).refine(v => v.password === v.again, { path: ['again'], error: 'The two passwords don’t match.' })
    .refine(v => v.password !== v.current, { path: ['password'], error: 'Choose a new password, not the current one.' }),
  report: z.object({ location_id: id('a place'), category_id: id('a type of problem'), title: text('what is wrong', 5, 120), description: optional(2000) }),
  slip: z.object({ location_code: code('the place code'), category_id: id('a type of problem'), title: text('what is wrong', 5, 120), description: optional(2000), reported_for: optional(100) }),
  comment: z.object({ note: text('a comment', 2, 1000) }),
  assign: z.object({ assignee_id: id('who will do the work'), priority: oneOf(PRIORITIES, 'a priority'), due_on: date }),
  resolve: z.object({ note: text('what was done', 3, 1000) }),
  close: z.object({ outcome: z.enum(['duplicate', 'not_an_issue'], { error: 'Choose a reason.' }), duplicate_number: z.string().trim().default(''), note: optional(1000) }),
  reopen: z.object({ note: text('what is still wrong', 3, 1000) }),
  person: z.object({ full_name: text('a name', 2, 100), role: oneOf(ROLES, 'a role'), class_name: optional(40), username: z.union([z.literal(''), username]).default('') }),
  place: z.object({ code: code('a place code'), name: text('a place name', 2, 80), type: oneOf(PLACES, 'a type of place') }),
  category: z.object({ name: text('a name', 2, 40) })
};

/** Returns clean data, or a message for each field that needs fixing. */
function check(form, body) {
  const r = forms[form].safeParse(body || {});
  if (r.success) return { data: r.data, errors: null };
  const errors = {};
  for (const i of r.error.issues) errors[i.path[0]] ??= i.message;
  return { data: null, errors };
}
module.exports = { check, ROLES, PLACES, STATUSES, PRIORITIES, OUTCOMES };
