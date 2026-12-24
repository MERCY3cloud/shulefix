CREATE TABLE schools (
  id serial PRIMARY KEY,
  name text NOT NULL,
  county text NOT NULL DEFAULT '',
  code text NOT NULL UNIQUE CHECK (code = upper(code)),
  next_report integer NOT NULL DEFAULT 1,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id serial PRIMARY KEY,
  school_id integer NOT NULL REFERENCES schools (id),
  full_name text NOT NULL,
  username text NOT NULL CHECK (username = lower(username)),
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('student', 'teacher', 'maintenance', 'admin')),
  class_name text NOT NULL DEFAULT '',
  can_enter_slips boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, username),
  UNIQUE (school_id, id)
);

CREATE TABLE locations (
  id serial PRIMARY KEY,
  school_id integer NOT NULL REFERENCES schools (id),
  code text NOT NULL CHECK (code = upper(code)),
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('classroom', 'laboratory', 'library', 'washroom', 'dormitory', 'dining', 'office', 'grounds', 'other')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, code),
  UNIQUE (school_id, id)
);

CREATE TABLE categories (
  id serial PRIMARY KEY,
  school_id integer NOT NULL REFERENCES schools (id),
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, name),
  UNIQUE (school_id, id)
);

-- Links carry school_id, so the database itself refuses to join one school's report to another's records.
CREATE TABLE reports (
  id serial PRIMARY KEY,
  school_id integer NOT NULL REFERENCES schools (id),
  number integer NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  location_id integer NOT NULL,
  category_id integer NOT NULL,
  reporter_id integer NOT NULL,
  source text NOT NULL DEFAULT 'online' CHECK (source IN ('online', 'slip')),
  reported_for text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'resolved')),
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  assignee_id integer,
  due_on date,
  first_assigned_at timestamptz,
  resolved_at timestamptz,
  outcome text CHECK (outcome IN ('fixed', 'duplicate', 'not_an_issue')),
  duplicate_of integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, number),
  UNIQUE (school_id, id),
  FOREIGN KEY (school_id, location_id) REFERENCES locations (school_id, id),
  FOREIGN KEY (school_id, category_id) REFERENCES categories (school_id, id),
  FOREIGN KEY (school_id, reporter_id) REFERENCES users (school_id, id),
  FOREIGN KEY (school_id, assignee_id) REFERENCES users (school_id, id),
  FOREIGN KEY (school_id, duplicate_of) REFERENCES reports (school_id, id),
  CONSTRAINT resolved_is_complete CHECK (
    (status = 'resolved' AND resolved_at IS NOT NULL AND outcome IS NOT NULL) OR
    (status <> 'resolved' AND resolved_at IS NULL AND outcome IS NULL)),
  CONSTRAINT work_has_a_worker CHECK (status <> 'in_progress' OR assignee_id IS NOT NULL),
  CONSTRAINT duplicate_link CHECK ((duplicate_of IS NOT NULL) = (outcome IS NOT NULL AND outcome = 'duplicate')),
  CONSTRAINT not_its_own_duplicate CHECK (duplicate_of IS NULL OR duplicate_of <> id)
);
CREATE INDEX reports_by_status ON reports (school_id, status, created_at DESC);
CREATE INDEX reports_by_place ON reports (school_id, location_id, category_id);
CREATE INDEX reports_by_assignee ON reports (assignee_id);
CREATE INDEX reports_by_reporter ON reports (reporter_id);

CREATE TABLE photos (
  id serial PRIMARY KEY,
  school_id integer NOT NULL,
  report_id integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('problem', 'repair')),
  data bytea NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  uploaded_by integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, report_id) REFERENCES reports (school_id, id),
  FOREIGN KEY (school_id, uploaded_by) REFERENCES users (school_id, id)
);
CREATE INDEX photos_by_report ON photos (report_id);

CREATE TABLE report_events (
  id serial PRIMARY KEY,
  school_id integer NOT NULL,
  report_id integer NOT NULL,
  actor_id integer NOT NULL,
  type text NOT NULL CHECK (type IN ('created', 'assigned', 'priority', 'status', 'comment', 'reopened', 'photo')),
  detail text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, report_id) REFERENCES reports (school_id, id),
  FOREIGN KEY (school_id, actor_id) REFERENCES users (school_id, id)
);
CREATE INDEX events_by_report ON report_events (report_id, id);

CREATE TABLE notifications (
  id serial PRIMARY KEY,
  school_id integer NOT NULL,
  user_id integer NOT NULL,
  report_id integer NOT NULL,
  message text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (school_id, user_id) REFERENCES users (school_id, id),
  FOREIGN KEY (school_id, report_id) REFERENCES reports (school_id, id)
);
CREATE INDEX notifications_by_user ON notifications (user_id, id DESC);

-- Only a fingerprint of the session cookie is stored, so a copy of this table can't be used to sign in.
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  own_device boolean NOT NULL DEFAULT false,
  flash text NOT NULL DEFAULT '',
  expires_at timestamptz NOT NULL
);
