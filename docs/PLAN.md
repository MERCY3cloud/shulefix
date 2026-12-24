# ShuleFix: design and roadmap

Status: steps 1 to 8 are built and tested. Step 9 has settings and a guide, but nothing is online yet.

## 1. Technology choices

| Part | Choice | Why | Considered instead |
|---|---|---|---|
| Server | Node.js + Express | One language throughout, small, widely documented, easy to explain to judges | Django (good, but a second language) |
| Pages | HTML rendered on the server (EJS), with small scripts where needed | Loads quickly on slow connections and old school computers; forms still work if a script fails | React or Next.js: more to download, build and explain, with little gain for forms and lists |
| Database | PostgreSQL | Relational rules, transactions and strong reporting queries | MongoDB (weak fit for linked records), SQLite (hard to host with several users) |
| Local database | PGlite (PostgreSQL that runs inside Node) | Same SQL with nothing to install; tests get a clean database each run | Requiring everyone to set up a PostgreSQL server |
| Photos | Resized with sharp, stored in their own PostgreSQL table | Free web hosts wipe their disks on restart. One backup covers everything | Cloud storage: better at large scale, so the code keeps photos behind one small module that can be swapped |
| Charts | Drawn on the server as SVG | No chart library to download; works on slow connections | Chart.js |
| Passwords | Argon2id | Current recommended password hashing | bcrypt |
| Checking input | Zod | Same rules for every form, clear error messages | Hand-written checks |

## 2. Architecture

```
Browser (phone, laptop or shared school computer)
   |  HTTPS: pages, forms, photo uploads
Express server
   |- security:   headers, sessions, forms only from our own site, sign-in limits
   |- access:     who are you? which school? what may you do?
   |- routes:     read the request, check the input, choose the page
   |- services:   the rules (report, assign, resolve, notify, analyse)
   |- photos:     check, resize, remove location data, save
PostgreSQL: schools, users, places, reports, history, photos, notifications, sessions
```

Rules that hold everywhere:
- Routes never contain SQL. Services own the rules and the queries.
- Every query is limited to the signed-in user's school.
- A status change, its history entry and its notifications are saved in one transaction: all or nothing.
- Permissions are checked on the server. Hiding a button is never the protection.

## 3. Database

All tables have `id` and `created_at`. Tables marked * also carry `school_id`.

| Table | Main columns |
|---|---|
| schools | name, county, code (unique; used at sign-in) |
| users* | full_name, username (unique within a school), password_hash, role, class_name, can_enter_slips, active, must_change_password |
| locations* | code, name, type (classroom, laboratory, library, washroom, dormitory, dining hall, office, grounds, other), block, active |
| categories* | name (Plumbing, Electrical, Furniture, Roofing, Doors and windows, Sanitation, Other), active |
| reports* | number (1, 2, 3 per school), title, description, location_id, category_id, reporter_id, source (online or slip), reported_for, status, priority, assignee_id, due_on, first_assigned_at, resolved_at, outcome, duplicate_of |
| photos* | report_id, kind (problem or repair), data, width, height, uploaded_by |
| report_events* | report_id, actor_id, type (created, assigned, priority, status, comment, reopened), detail, note |
| notifications* | user_id, report_id, message, read_at |
| sessions | token_hash, user_id, own_device, expires_at |

```
schools 1--* users, locations, categories, reports
reports *--1 locations, categories, users (reporter), users (assignee, optional)
reports 1--* photos, report_events, notifications
reports *--1 reports (duplicate_of, optional)
```

Rules enforced by the database itself:
- `status` is only pending, in_progress or resolved; `priority` is only low, medium, high or urgent.
- A resolved report must have `resolved_at` and an `outcome` (fixed, duplicate or not_an_issue). An unresolved one must have neither.
- An in-progress report must have an assignee.
- Links include `school_id`, so a report can't point to another school's location or user.
- Used locations, categories and people are deactivated, not deleted, so history stays correct.

## 4. Roles and permissions

| Action | Student | Teacher | Maintenance | Administrator |
|---|---|---|---|---|
| Submit a report with a photo | Yes | Yes | Yes | Yes |
| See reports | Own | Own, plus open reports in the school | Assigned to them | All in the school |
| Add a comment | Own | Own | Assigned | All |
| Set priority, assign, mark duplicate | No | No | No | Yes |
| Start work | No | No | Assigned | Yes |
| Resolve, with note and repair photo | No | No | Assigned | Yes |
| Reopen within 14 days if not really fixed | Own | Own | No | Yes |
| See analytics and export CSV | No | No | No | Yes |
| Manage people, locations, categories | No | No | No | Yes |

- There is no public sign-up. Administrators add people one at a time or from a CSV file, with temporary passwords that must be changed. This protects students and keeps out false reports.
- People sign in with school code, username and password. No email or phone is needed, because many students have neither.
- New schools are created with a private setup code, so one installation can serve many schools.

### Students without phones

- **Shared computer:** the computer remembers the school, never the student. Signed out after 3 minutes without use, and pages are never kept by the browser.
- **Paper slips:** students write the place code from the door label. A teacher, administrator or chosen class rep enters slips. The dashboard warns if none have been entered for 3 days.
- **Photos** are optional when reporting. Staff can add them later.
- **Noticeboard sheet:** a printed list of what was fixed and what is open, without student names.

## 5. Report life cycle

```
Pending --assign and start--> In Progress --resolve--> Resolved
   |                                                     |
   +--duplicate or not an issue--> Resolved              +--reopen--> Pending
```

Notifications: reporter when received, assigned, started, resolved or commented on; assignee when assigned or reopened; administrators when a new or reopened report arrives.

## 6. Analytics, all calculated from the tables

| Figure | Calculation |
|---|---|
| Total, pending, in progress, resolved | Count of reports by status in the chosen dates |
| Outstanding and overdue | Not resolved; past `due_on` |
| Time to assign, time to fix | Median from creation to `first_assigned_at` and `resolved_at` (outcome fixed only) |
| Recurring problems | Same location and category reported 2 or more times in 90 days, not counting duplicates |
| By category, by location | Counts, with open and resolved split |
| Reported and resolved over time | Weekly counts |
| Maintenance performance | Per person: resolved, still open, median time, reopened |

Nothing is stored as a finished total, so figures can't drift from the records. Empty periods say "No reports yet". Demo data goes only into a separate demo school, clearly labelled.

## 7. Project structure

```
shulefix/
  src/
    server.js  app.js  config.js
    db/          connection, migrations/*.sql, seed-demo.js
    middleware/  session, uploads
    routes/      auth, reports, admin
    services/    accounts, reports, photos, school, analytics
    validation.js  form rules
  views/         layouts, reports, admin, analytics, auth
  public/        styles, small scripts
  tests/         one file per feature, run against a real database
```

Pages: sign in; my reports; new report; report detail; assigned to me; dashboard; analytics; people; locations and categories; notifications; account.

## 8. Roadmap

Each step ends with passing tests and a check in the browser before the next begins.

1. **Foundation:** project, database migrations, settings, error pages.
2. **Accounts:** school setup, sign-in, sessions, roles. Test: every page against every role, and one school against another.
3. **Reporting (priority 1):** form, photo upload, my reports, report detail. Test: bad files, missing fields, saved record and photo.
4. **Administrator dashboard (priority 2):** list, search, filters, assign, priority, status, duplicates, history; the maintenance person's task page.
5. **Notifications:** in-app, saved in the same transaction as the change.
6. **Analytics (priority 3):** figures, charts, CSV export. Test: known records must give hand-calculated answers, and must change after a report is resolved.
7. **School management:** people, CSV import, locations, categories.
8. **Hardening:** rate limits, accessibility, phone layout, slow connection, full walk-through as each role.
9. **Deployment:** hosting settings, backup and restore guide, health check, demo school.
10. **Competition material:** README, demo script, submission text.

## 9. Known limits and risks

- **Free hosting sleeps.** Render's free service stops after 15 idle minutes and takes about a minute to wake. Open it before a demo; a real school should use a paid plan or its own computer.
- **Photo space.** Neon's free database allows about 1 GB, which is several thousand resized photos. Move photos to cloud storage beyond that.
- **Notifications are in-app only at first.** SMS suits schools better than email, but it costs money and needs an account with a provider.
- **Safety reports.** ShuleFix is not an emergency service. The form will tell people to alert a teacher at once about exposed wires, fire or collapse.
- **Real use.** Impact can only be measured by trying it in a school, even with one block for one week.
