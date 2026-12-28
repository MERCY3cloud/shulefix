# ShuleFix

**School maintenance reporting that works even where students have no phones.**

Broken taps, desks, lights and toilets often go unfixed because nobody reports them, or because reports get lost. ShuleFix records each problem, gives it to someone, follows it until it is fixed, and shows the school what keeps breaking.

## How problems get reported

| Way in | Who |
|---|---|
| **Shared school computer** | Students sign in with a school code, username and password. No email or phone needed. After 3 minutes without use, they are signed out. |
| **Paper slips** | Students write on a printed slip, using the code on the door. A class rep or teacher types the slips in. |
| **Staff phone or computer** | Teachers and maintenance staff report on the spot and add photos. |

A printed noticeboard sheet tells students what was fixed, so they can see that reporting works.

## What works

- Reports with place, type, details and an optional photo
- Assigning, priorities, due dates, repair notes and photos, duplicates, reopening, full history
- Updates inside the app when a report is received, assigned, started, commented on, fixed or reopened
- Analytics counted from the database each time the page opens: totals, time to assign and fix, trends, types, places, recurring problems, team performance, CSV download
- People (one at a time or from a CSV file), places, problem types
- Printable slips, door labels, sign-in slips and noticeboard sheet
- Several schools in one installation, kept fully apart

## Run it on your computer

You need Node.js 22 or later. No database setup is needed: without `DATABASE_URL`, ShuleFix uses a built-in PostgreSQL and saves to `data/`.

1. `npm install`
2. Copy `.env.example` to `.env`. Fill in `SETUP_CODE`, and `DEMO_PASSWORD` if you want the demo school: an invented school, code `DEMO`, clearly labelled on every page.
3. `npm start`, then open http://localhost:3000

To create a real school, open `/setup`. Then add places, add people, and print the slips and labels.

Demo usernames: `ruth` (administrator), `halima` (teacher), `hassan` and `mercy` (maintenance), `brian`, `ian` and `sharon` (students; Sharon also enters slips).

## Test it

`npm test` runs the real app against an empty database. To use a PostgreSQL server instead, set `TEST_DATABASE_URL` to an account that may create databases. It leaves its `shulefix_test_...` databases behind.

## Put it online

1. Create a PostgreSQL database, for example on Neon, and copy its connection address.
2. Push this folder to its own GitHub repository.
3. On Render, choose **New > Blueprint** and pick the repository. `render.yaml` holds the settings.
4. Enter `DATABASE_URL` and a private `SETUP_CODE` (12 or more random characters).
5. Open `/setup` on the new address and create the school.
6. Optional: add `DEMO_PASSWORD` to show the demo school. The sign-in page then has **Try the demo** buttons that open it without a password, so anyone can change the demo reports. They can't see other schools. Computers that belong to a real school don't show the buttons.

Free services sleep when idle and take about a minute to wake.

**Back up weekly:** `pg_dump --format=custom --file=shulefix.dump "YOUR_DATABASE_URL"`. This includes photos. Restore into an empty database with `pg_restore --no-owner --dbname="NEW_DATABASE_URL" shulefix.dump`. Keep backups private: they hold students' names.

**On a school's own server without HTTPS:** set `SECURE_COOKIES=off`, and use it only on a network the school trusts, because passwords would travel unprotected.

## Security

- Passwords are hashed with Argon2id. Session cookies are stored only as fingerprints.
- Every permission is checked on the server, and every query is limited to one school.
- Repeated wrong passwords are slowed down. Forms sent from other websites are refused.
- Photos are re-saved, which removes hidden data such as location.
- Teachers and maintenance staff can't see which student reported a problem. Administrators can.

## Limits

- Not for emergencies. Bare wires, fire or a falling roof must be told to a teacher at once.
- Updates appear in the app only. There is no SMS or email.
- It needs a connection to the server, over the internet or the school's network.
- The limit on wrong passwords is kept in memory, so it resets when the server restarts.
- It has not been tried in a real school yet.

## Built with

Node.js, Express, EJS, PostgreSQL (pg, PGlite), sharp, Argon2, Zod, Helmet, Multer.

**AI use:** Claude (Anthropic), through Claude Code, designed and wrote this version from the team's brief. TEAM: describe what you decided, changed and tested.

[Design and database](docs/PLAN.md)
