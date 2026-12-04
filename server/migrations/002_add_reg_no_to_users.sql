-- Add registration number column to users for attendance sheet matching and member profiles.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS reg_no VARCHAR(64);

CREATE INDEX IF NOT EXISTS users_reg_no_lower_idx
  ON users (LOWER(reg_no))
  WHERE reg_no IS NOT NULL AND TRIM(reg_no) <> '';
