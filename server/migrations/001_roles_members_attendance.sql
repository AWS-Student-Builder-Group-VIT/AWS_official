-- Incremental migration for role-based access, member management, and attendance tracking.
-- Safe to run repeatedly on an existing Neon PostgreSQL database.

-- 1. Adapt existing users table
ALTER TABLE users
  ALTER COLUMN password_hash DROP NOT NULL,
  ALTER COLUMN last_name SET DEFAULT '';

ALTER TABLE users
  ALTER COLUMN last_name DROP NOT NULL;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'member',
  ADD COLUMN IF NOT EXISTS domain VARCHAR(100),
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS google_id VARCHAR(255);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_role_check'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'member'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS users_email_lower_idx ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS users_google_id_idx ON users (google_id) WHERE google_id IS NOT NULL;

-- 2. Attendance sessions (one session per date)
CREATE TABLE IF NOT EXISTS attendance_sessions (
  id SERIAL PRIMARY KEY,
  date DATE UNIQUE NOT NULL,
  has_night_slip BOOLEAN NOT NULL DEFAULT FALSE,
  night_slip_purpose TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Attendance records (one record per member per session)
CREATE TABLE IF NOT EXISTS attendance_records (
  id SERIAL PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(16) NOT NULL CHECK (status IN ('present', 'absent')),
  night_slip_missed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (session_id, user_id)
);

CREATE INDEX IF NOT EXISTS attendance_records_user_id_idx ON attendance_records (user_id);
CREATE INDEX IF NOT EXISTS attendance_records_session_id_idx ON attendance_records (session_id);

-- 4. Role change audit log
CREATE TABLE IF NOT EXISTS role_changes (
  id SERIAL PRIMARY KEY,
  target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  old_role VARCHAR(20) NOT NULL CHECK (old_role IN ('admin', 'member')),
  new_role VARCHAR(20) NOT NULL CHECK (new_role IN ('admin', 'member')),
  changed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS role_changes_target_user_idx ON role_changes (target_user_id);
