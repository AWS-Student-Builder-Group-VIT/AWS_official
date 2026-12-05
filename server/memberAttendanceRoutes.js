import { Router } from 'express';
import jwt from 'jsonwebtoken';
import {
  authenticateGoogleIdentity,
  formatUserRow,
  isSuperAdminEmail,
  parseAdminEmails,
  splitFullName,
  verifyGoogleIdToken,
} from './rbac.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(value) {
  if (!DATE_REGEX.test(String(value ?? ''))) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured on the server.');
  }
  return secret;
}

export function createRequireAuth(pool) {
  return async function requireAuth(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, getJwtSecret());
    } catch {
      return res.status(401).json({ error: 'Invalid or expired session token' });
    }

    if (!decoded?.id) {
      return res.status(401).json({ error: 'Invalid session payload' });
    }

    try {
      const result = await pool.query('SELECT * FROM users WHERE id = $1 LIMIT 1', [decoded.id]);
      if (result.rows.length === 0) {
        return res.status(401).json({ error: 'User account not found' });
      }

      let row = result.rows[0];
      const adminEmailsSet = parseAdminEmails();
      const superAdmin = isSuperAdminEmail(row.email, adminEmailsSet);

      if (!superAdmin && (!row.is_active || row.deleted_at !== null)) {
        return res.status(403).json({ error: "You don't have access. Contact the admin." });
      }

      if (superAdmin && (row.role !== 'admin' || !row.is_active || row.deleted_at !== null)) {
        const synced = await pool.query(
          `UPDATE users
           SET role = 'admin', is_active = TRUE, deleted_at = NULL
           WHERE id = $1
           RETURNING *`,
          [row.id]
        );
        row = synced.rows[0];
      }

      const formatted = formatUserRow(row, adminEmailsSet);
      req.currentUser = formatted;
      req.user = { id: formatted.id, email: formatted.email, role: formatted.role };
      next();
    } catch (error) {
      console.error('Auth verification error:', error);
      return res.status(500).json({ error: 'Failed to verify user session' });
    }
  };
}

export function requireAdmin(req, res, next) {
  if (!req.currentUser) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (req.currentUser.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

export function createMemberAttendanceRouter(pool) {
  const router = Router();
  const requireAuth = createRequireAuth(pool);

  // ── Google Sign-In verification + RBAC linking ─────────────────
  router.post('/auth/google', async (req, res) => {
    try {
      const { credential } = req.body ?? {};
      const identity = await verifyGoogleIdToken(credential);
      const user = await authenticateGoogleIdentity({ pool, identity });
      const token = jwt.sign({ id: user.id }, getJwtSecret(), { expiresIn: '7d' });
      return res.json({ message: 'Login successful', token, user });
    } catch (error) {
      const status = error.status || 500;
      if (status >= 500) {
        console.error('Google auth error:', error);
      }
      return res.status(status).json({ error: error.message || 'Google sign-in failed' });
    }
  });

  // ── Google Sign-In redirect callback (mobile / iOS Safari ux_mode="redirect") ──
  router.post('/auth/google/redirect', async (req, res) => {
    try {
      const { credential } = req.body ?? {};
      const identity = await verifyGoogleIdToken(credential);
      const user = await authenticateGoogleIdentity({ pool, identity });
      const token = jwt.sign({ id: user.id }, getJwtSecret(), { expiresIn: '7d' });
      return res.redirect(303, `/login#google_jwt=${encodeURIComponent(token)}`);
    } catch (error) {
      if ((error.status || 500) >= 500) {
        console.error('Google redirect auth error:', error);
      }
      const msg = encodeURIComponent(error.message || 'Google sign-in failed');
      return res.redirect(303, `/login#auth_error=${msg}`);
    }
  });

  router.get('/auth/google/redirect', (req, res) => {
    return res.redirect(302, '/login');
  });

  // ── Logged-in Member Portal (/api/me) ──────────────────────────
  router.get('/me', requireAuth, async (req, res) => {
    try {
      const recordsRes = await pool.query(
        `SELECT s.id AS session_id,
                TO_CHAR(s.date, 'YYYY-MM-DD') AS date,
                s.has_night_slip,
                s.night_slip_purpose,
                ar.status,
                ar.night_slip_missed
         FROM attendance_records ar
         JOIN attendance_sessions s ON s.id = ar.session_id
         WHERE ar.user_id = $1
         ORDER BY s.date DESC`,
        [req.currentUser.id]
      );

      let totalPresent = 0;
      let totalAbsent = 0;
      const absentDates = [];
      const nightSlipsMissed = [];

      for (const row of recordsRes.rows) {
        if (row.status === 'present') {
          totalPresent += 1;
        } else if (row.status === 'absent') {
          totalAbsent += 1;
          absentDates.push({
            sessionId: row.session_id,
            date: row.date,
          });
        }

        if (row.night_slip_missed) {
          nightSlipsMissed.push({
            sessionId: row.session_id,
            date: row.date,
            purpose: row.night_slip_purpose || 'Not specified',
          });
        }
      }

      return res.json({
        user: req.currentUser,
        summary: {
          totalSessions: recordsRes.rows.length,
          totalPresent,
          totalAbsent,
          nightSlipsMissed: nightSlipsMissed.length,
        },
        absentDates,
        nightSlipsMissed,
      });
    } catch (error) {
      console.error('GET /api/me error:', error);
      return res.status(500).json({ error: 'Failed to load your portal data' });
    }
  });

  // ── Admin: List Members ────────────────────────────────────────
  router.get('/admin/members', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { search = '', domain = '', role = '', status = 'all' } = req.query;
      const conditions = [];
      const values = [];

      const trimmedSearch = String(search).trim().toLowerCase();
      if (trimmedSearch) {
        values.push(`%${trimmedSearch}%`);
        const idx = values.length;
        conditions.push(
          `(LOWER(CONCAT(COALESCE(first_name, ''), ' ', COALESCE(last_name, ''))) LIKE $${idx} OR LOWER(email) LIKE $${idx} OR LOWER(COALESCE(reg_no, '')) LIKE $${idx} OR LOWER(COALESCE(domain, '')) LIKE $${idx})`
        );
      }

      const trimmedDomain = String(domain).trim().toLowerCase();
      if (trimmedDomain && trimmedDomain !== 'all') {
        values.push(trimmedDomain);
        conditions.push(`LOWER(COALESCE(domain, '')) = $${values.length}`);
      }

      const trimmedRole = String(role).trim().toLowerCase();
      if (trimmedRole === 'admin' || trimmedRole === 'member') {
        values.push(trimmedRole);
        conditions.push(`role = $${values.length}`);
      }

      const trimmedStatus = String(status).trim().toLowerCase();
      if (trimmedStatus === 'active') {
        conditions.push('is_active = TRUE AND deleted_at IS NULL');
      } else if (trimmedStatus === 'inactive') {
        conditions.push('(is_active = FALSE OR deleted_at IS NOT NULL)');
      }

      const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const membersRes = await pool.query(
        `SELECT * FROM users ${whereClause} ORDER BY is_active DESC, (deleted_at IS NOT NULL) ASC, created_at DESC, id DESC`,
        values
      );

      const domainsRes = await pool.query(
        `SELECT DISTINCT TRIM(domain) AS domain
         FROM users
         WHERE domain IS NOT NULL AND TRIM(domain) <> ''
         ORDER BY domain ASC`
      );

      const adminEmailsSet = parseAdminEmails();
      return res.json({
        members: membersRes.rows.map((row) => formatUserRow(row, adminEmailsSet)),
        domains: domainsRes.rows.map((r) => r.domain),
      });
    } catch (error) {
      console.error('GET /api/admin/members error:', error);
      return res.status(500).json({ error: 'Failed to fetch members' });
    }
  });

  // ── Admin: Pre-register / Add Member ───────────────────────────
  router.post('/admin/members', requireAuth, requireAdmin, async (req, res) => {
    const { name, email, reg_no: regNoBody, regNo: regNoCamel, domain = '', role = 'member' } = req.body ?? {};
    const cleanName = String(name ?? '').trim();
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const cleanRegNo = String(regNoBody ?? regNoCamel ?? '').trim().toUpperCase() || null;
    const cleanDomain = String(domain ?? '').trim() || null;
    const requestedRole = String(role ?? 'member').trim().toLowerCase();

    if (!cleanName) {
      return res.status(400).json({ error: 'Member name is required' });
    }
    if (!EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please provide a valid Gmail / email address' });
    }
    if (!['admin', 'member'].includes(requestedRole)) {
      return res.status(400).json({ error: 'Role must be admin or member' });
    }

    const adminEmailsSet = parseAdminEmails();
    const finalRole = isSuperAdminEmail(cleanEmail, adminEmailsSet) ? 'admin' : requestedRole;
    const { firstName, lastName } = splitFullName(cleanName);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existingRes = await client.query(
        'SELECT * FROM users WHERE LOWER(email) = $1 FOR UPDATE',
        [cleanEmail]
      );

      let resultRow;
      if (existingRes.rows.length > 0) {
        const existing = existingRes.rows[0];
        if (existing.is_active && existing.deleted_at === null) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'A member with this email already exists.' });
        }

        const reactivated = await client.query(
          `UPDATE users
           SET first_name = $1,
               last_name = $2,
               email = $3,
               reg_no = COALESCE($4, reg_no),
               domain = $5,
               role = $6,
               is_active = TRUE,
               deleted_at = NULL
           WHERE id = $7
           RETURNING *`,
          [firstName, lastName, cleanEmail, cleanRegNo, cleanDomain, finalRole, existing.id]
        );
        resultRow = reactivated.rows[0];

        if (existing.role !== finalRole) {
          await client.query(
            `INSERT INTO role_changes (target_user_id, old_role, new_role, changed_by)
             VALUES ($1, $2, $3, $4)`,
            [existing.id, existing.role, finalRole, req.currentUser.id]
          );
        }
      } else {
        const inserted = await client.query(
          `INSERT INTO users (first_name, last_name, email, reg_no, domain, role, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, TRUE)
           RETURNING *`,
          [firstName, lastName, cleanEmail, cleanRegNo, cleanDomain, finalRole]
        );
        resultRow = inserted.rows[0];
      }

      await client.query('COMMIT');
      return res.status(201).json({
        message: 'Member added successfully',
        member: formatUserRow(resultRow, adminEmailsSet),
      });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('POST /api/admin/members error:', error);
      return res.status(500).json({ error: 'Failed to add member' });
    } finally {
      client.release();
    }
  });

  // ── Admin: Sync & Auto-Create Members from Uploaded Attendance Sheet ──
  router.post('/admin/members/sync-upload', requireAuth, requireAdmin, async (req, res) => {
    const { entries } = req.body ?? {};
    if (!Array.isArray(entries) || entries.length === 0) {
      return res.status(400).json({ error: 'Uploaded entries list cannot be empty' });
    }

    const adminEmailsSet = parseAdminEmails();
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      const existingUsersRes = await client.query('SELECT * FROM users FOR UPDATE');

      const byEmail = new Map();
      const byRegNo = new Map();
      const byName = new Map();

      const indexUser = (row) => {
        const emailKey = String(row.email || '').trim().toLowerCase();
        if (emailKey) byEmail.set(emailKey, row);

        const regKey = String(row.reg_no || '').trim().toLowerCase();
        if (regKey) byRegNo.set(regKey, row);

        const nameKey = [row.first_name, row.last_name]
          .filter(Boolean)
          .join(' ')
          .trim()
          .replace(/\s+/g, ' ')
          .toLowerCase();
        if (nameKey) {
          const arr = byName.get(nameKey) || [];
          arr.push(row);
          byName.set(nameKey, arr);
        }
      };

      for (const row of existingUsersRes.rows) {
        indexUser(row);
      }

      const createdMembers = [];
      const matchedEntries = [];
      const unmatchedEntries = [];
      const inactiveSkipped = [];
      const seenMemberIds = new Set();

      for (const rawEntry of entries) {
        const cleanName = String(rawEntry?.name ?? '').trim().replace(/\s+/g, ' ');
        const cleanEmail = String(rawEntry?.email ?? '').trim().toLowerCase();
        const cleanRegNo = String(rawEntry?.regNo ?? rawEntry?.reg_no ?? '').trim().toUpperCase();
        const cleanDomain = String(rawEntry?.domain ?? '').trim();

        let existing = null;
        if (cleanEmail && byEmail.has(cleanEmail)) {
          existing = byEmail.get(cleanEmail);
        } else if (cleanRegNo && byRegNo.has(cleanRegNo.toLowerCase())) {
          existing = byRegNo.get(cleanRegNo.toLowerCase());
        } else if (cleanName) {
          const candidates = byName.get(cleanName.toLowerCase()) || [];
          if (candidates.length === 1) {
            existing = candidates[0];
          }
        }

        if (existing) {
          if (!existing.is_active || existing.deleted_at !== null) {
            inactiveSkipped.push({
              name: cleanName || existing.email,
              email: cleanEmail || existing.email,
              regNo: cleanRegNo || existing.reg_no || '',
            });
            continue;
          }

          if (seenMemberIds.has(existing.id)) continue;

          // Backfill reg_no or domain if missing in DB and present in sheet
          const shouldSetRegNo = cleanRegNo && !String(existing.reg_no || '').trim();
          const shouldSetDomain = cleanDomain && !String(existing.domain || '').trim();
          if (shouldSetRegNo || shouldSetDomain) {
            const updatedRes = await client.query(
              `UPDATE users
               SET reg_no = COALESCE(NULLIF(TRIM(reg_no), ''), $1),
                   domain = COALESCE(NULLIF(TRIM(domain), ''), $2)
               WHERE id = $3
               RETURNING *`,
              [cleanRegNo || null, cleanDomain || null, existing.id]
            );
            existing = updatedRes.rows[0];
            indexUser(existing);
          }

          seenMemberIds.add(existing.id);
          matchedEntries.push({
            uploadedName: cleanName || cleanEmail || cleanRegNo,
            member: formatUserRow(existing, adminEmailsSet),
            isNew: false,
          });
          continue;
        }

        // Not found in DB: if valid email exists, auto-create as 'member' (or super admin if in ADMIN_EMAILS)
        if (EMAIL_REGEX.test(cleanEmail)) {
          const displayName = cleanName || cleanEmail.split('@')[0];
          const { firstName, lastName } = splitFullName(displayName);
          const role = isSuperAdminEmail(cleanEmail, adminEmailsSet) ? 'admin' : 'member';

          const insertedRes = await client.query(
            `INSERT INTO users (first_name, last_name, email, reg_no, domain, role, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE)
             RETURNING *`,
            [
              firstName,
              lastName,
              cleanEmail,
              cleanRegNo || null,
              cleanDomain || null,
              role,
            ]
          );
          const createdRow = insertedRes.rows[0];
          indexUser(createdRow);
          seenMemberIds.add(createdRow.id);

          const formatted = formatUserRow(createdRow, adminEmailsSet);
          createdMembers.push(formatted);
          matchedEntries.push({
            uploadedName: displayName,
            member: formatted,
            isNew: true,
          });
        } else if (cleanName || cleanRegNo) {
          unmatchedEntries.push({
            uploadedName: cleanName || cleanRegNo,
            regNo: cleanRegNo,
            email: cleanEmail,
          });
        }
      }

      await client.query('COMMIT');
      return res.json({
        createdMembers,
        matchedEntries,
        unmatchedEntries,
        inactiveSkipped,
      });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('POST /api/admin/members/sync-upload error:', error);
      return res.status(500).json({ error: 'Failed to sync uploaded members with database' });
    } finally {
      client.release();
    }
  });

  // ── Admin: Update Member (role, name, domain, is_active) ───────
  router.patch('/admin/members/:id', requireAuth, requireAdmin, async (req, res) => {
    const memberId = Number(req.params.id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      return res.status(400).json({ error: 'Invalid member ID' });
    }

    const { role, name, reg_no: regNoBody, regNo: regNoCamel, domain, is_active: isActive } = req.body ?? {};
    if (role !== undefined && !['admin', 'member'].includes(role)) {
      return res.status(400).json({ error: 'Role must be admin or member' });
    }
    if (name !== undefined && !String(name).trim()) {
      return res.status(400).json({ error: 'Name cannot be empty' });
    }
    if (isActive !== undefined && typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'is_active must be a boolean' });
    }

    const adminEmailsSet = parseAdminEmails();
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      const targetRes = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [memberId]);
      if (targetRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Member not found' });
      }

      const target = targetRes.rows[0];
      const targetIsSuperAdmin = isSuperAdminEmail(target.email, adminEmailsSet);

      if (targetIsSuperAdmin && (role === 'member' || isActive === false)) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Super admin cannot be demoted or deactivated.' });
      }

      if (role !== undefined && role !== target.role) {
        if (target.id === req.currentUser.id && role !== 'admin') {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'You cannot demote yourself.' });
        }
        if (target.role === 'admin' && role === 'member' && target.is_active && target.deleted_at === null) {
          const cntRes = await client.query(
            `SELECT COUNT(*)::int AS count
             FROM users
             WHERE role = 'admin' AND is_active = TRUE AND deleted_at IS NULL`
          );
          if ((cntRes.rows[0]?.count ?? 0) <= 1) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cannot demote the last remaining admin.' });
          }
        }
      }

      if (isActive === false) {
        if (target.id === req.currentUser.id) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'You cannot deactivate yourself.' });
        }
        if (target.role === 'admin' && target.is_active && target.deleted_at === null) {
          const cntRes = await client.query(
            `SELECT COUNT(*)::int AS count
             FROM users
             WHERE role = 'admin' AND is_active = TRUE AND deleted_at IS NULL`
          );
          if ((cntRes.rows[0]?.count ?? 0) <= 1) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cannot deactivate the last remaining admin.' });
          }
        }
      }

      let nextFirstName = target.first_name;
      let nextLastName = target.last_name;
      if (name !== undefined) {
        const split = splitFullName(name);
        nextFirstName = split.firstName;
        nextLastName = split.lastName;
      }

      const regNoInput = regNoBody !== undefined ? regNoBody : regNoCamel;
      const nextRegNo = regNoInput !== undefined ? (String(regNoInput ?? '').trim().toUpperCase() || null) : target.reg_no;
      const nextDomain = domain !== undefined ? (String(domain ?? '').trim() || null) : target.domain;
      const nextRole = targetIsSuperAdmin ? 'admin' : (role !== undefined ? role : target.role);
      const nextIsActive = targetIsSuperAdmin ? true : (isActive !== undefined ? isActive : target.is_active);
      const nextDeletedAt = nextIsActive ? null : (target.deleted_at || new Date());

      const updatedRes = await client.query(
        `UPDATE users
         SET first_name = $1,
             last_name = $2,
             reg_no = $3,
             domain = $4,
             role = $5,
             is_active = $6,
             deleted_at = $7
         WHERE id = $8
         RETURNING *`,
        [nextFirstName, nextLastName, nextRegNo, nextDomain, nextRole, nextIsActive, nextDeletedAt, target.id]
      );

      if (role !== undefined && nextRole !== target.role) {
        await client.query(
          `INSERT INTO role_changes (target_user_id, old_role, new_role, changed_by)
           VALUES ($1, $2, $3, $4)`,
          [target.id, target.role, nextRole, req.currentUser.id]
        );
      }

      await client.query('COMMIT');
      return res.json({
        message: 'Member updated successfully',
        member: formatUserRow(updatedRes.rows[0], adminEmailsSet),
      });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('PATCH /api/admin/members/:id error:', error);
      return res.status(500).json({ error: 'Failed to update member' });
    } finally {
      client.release();
    }
  });

  // ── Admin: Soft Delete Member ──────────────────────────────────
  router.delete('/admin/members/:id', requireAuth, requireAdmin, async (req, res) => {
    const memberId = Number(req.params.id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      return res.status(400).json({ error: 'Invalid member ID' });
    }

    const adminEmailsSet = parseAdminEmails();
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      const targetRes = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [memberId]);
      if (targetRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Member not found' });
      }

      const target = targetRes.rows[0];
      if (isSuperAdminEmail(target.email, adminEmailsSet)) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'Super admin cannot be removed.' });
      }
      if (target.id === req.currentUser.id) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'You cannot remove yourself.' });
      }
      if (target.role === 'admin' && target.is_active && target.deleted_at === null) {
        const cntRes = await client.query(
          `SELECT COUNT(*)::int AS count
           FROM users
           WHERE role = 'admin' AND is_active = TRUE AND deleted_at IS NULL`
        );
        if ((cntRes.rows[0]?.count ?? 0) <= 1) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Cannot remove the last remaining admin.' });
        }
      }

      const deletedRes = await client.query(
        `UPDATE users
         SET is_active = FALSE,
             deleted_at = COALESCE(deleted_at, NOW())
         WHERE id = $1
         RETURNING *`,
        [target.id]
      );

      await client.query('COMMIT');
      return res.json({
        message: 'Member removed (attendance history preserved)',
        member: formatUserRow(deletedRes.rows[0], adminEmailsSet),
      });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('DELETE /api/admin/members/:id error:', error);
      return res.status(500).json({ error: 'Failed to remove member' });
    } finally {
      client.release();
    }
  });

  // ── Admin: List Attendance Sessions (for calendar & recent dates) ──
  router.get('/admin/attendance/sessions', requireAuth, requireAdmin, async (req, res) => {
    const month = String(req.query.month ?? '').trim();
    if (month && !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: 'Month must be YYYY-MM' });
    }

    const rawLimit = Number(req.query.limit ?? 60);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 && rawLimit <= 365 ? rawLimit : 60;

    try {
      const values = [];
      let whereClause = '';
      if (month) {
        values.push(month);
        whereClause = `WHERE TO_CHAR(s.date, 'YYYY-MM') = $1`;
      }
      values.push(limit);

      const sessionsRes = await pool.query(
        `SELECT s.id,
                TO_CHAR(s.date, 'YYYY-MM-DD') AS date,
                s.has_night_slip,
                s.night_slip_purpose,
                s.created_by,
                s.created_at,
                s.updated_at,
                TRIM(CONCAT(COALESCE(creator.first_name, ''), ' ', COALESCE(creator.last_name, ''))) AS created_by_name,
                creator.email AS created_by_email,
                COUNT(ar.id)::int AS total_count,
                COUNT(ar.id) FILTER (WHERE ar.status = 'present')::int AS present_count,
                COUNT(ar.id) FILTER (WHERE ar.status = 'absent')::int AS absent_count,
                COUNT(ar.id) FILTER (WHERE ar.night_slip_missed = TRUE)::int AS night_slip_missed_count
         FROM attendance_sessions s
         LEFT JOIN attendance_records ar ON ar.session_id = s.id
         LEFT JOIN users creator ON creator.id = s.created_by
         ${whereClause}
         GROUP BY s.id, creator.first_name, creator.last_name, creator.email
         ORDER BY s.date DESC
         LIMIT $${values.length}`,
        values
      );

      return res.json({
        sessions: sessionsRes.rows.map((s) => ({
          id: s.id,
          date: s.date,
          hasNightSlip: Boolean(s.has_night_slip),
          nightSlipPurpose: s.night_slip_purpose || '',
          createdBy: s.created_by,
          createdByName: s.created_by_name || s.created_by_email || '',
          createdAt: s.created_at,
          updatedAt: s.updated_at || s.created_at,
          totalCount: s.total_count,
          presentCount: s.present_count,
          absentCount: s.absent_count,
          nightSlipMissedCount: s.night_slip_missed_count,
        })),
      });
    } catch (error) {
      console.error('GET /api/admin/attendance/sessions error:', error);
      return res.status(500).json({ error: 'Failed to fetch recent attendance sessions' });
    }
  });

  // ── Admin: Load Attendance Session by Date ─────────────────────
  router.get('/admin/attendance', requireAuth, requireAdmin, async (req, res) => {
    const date = String(req.query.date ?? '').trim();
    if (!isValidIsoDate(date)) {
      return res.status(400).json({ error: 'Valid date (YYYY-MM-DD) is required' });
    }

    try {
      const sessionRes = await pool.query(
        `SELECT s.id,
                TO_CHAR(s.date, 'YYYY-MM-DD') AS date,
                s.has_night_slip,
                s.night_slip_purpose,
                s.created_by,
                s.created_at,
                s.updated_at,
                TRIM(CONCAT(COALESCE(creator.first_name, ''), ' ', COALESCE(creator.last_name, ''))) AS created_by_name,
                creator.email AS created_by_email
         FROM attendance_sessions s
         LEFT JOIN users creator ON creator.id = s.created_by
         WHERE s.date = $1::date
         LIMIT 1`,
        [date]
      );

      if (sessionRes.rows.length === 0) {
        return res.json({ exists: false, session: null, records: [] });
      }

      const session = sessionRes.rows[0];
      const recordsRes = await pool.query(
        `SELECT ar.id,
                ar.user_id,
                ar.status,
                ar.night_slip_missed,
                ar.marked_by,
                ar.updated_at,
                u.first_name,
                u.last_name,
                u.email,
                u.reg_no,
                u.domain,
                TRIM(CONCAT(COALESCE(marker.first_name, ''), ' ', COALESCE(marker.last_name, ''))) AS marked_by_name,
                marker.email AS marked_by_email
         FROM attendance_records ar
         JOIN users u ON u.id = ar.user_id
         LEFT JOIN users marker ON marker.id = ar.marked_by
         WHERE ar.session_id = $1
         ORDER BY LOWER(u.first_name), LOWER(u.last_name), u.id`,
        [session.id]
      );

      return res.json({
        exists: true,
        session: {
          id: session.id,
          date: session.date,
          hasNightSlip: Boolean(session.has_night_slip),
          nightSlipPurpose: session.night_slip_purpose || '',
          createdBy: session.created_by,
          createdByName: session.created_by_name || session.created_by_email || '',
          createdAt: session.created_at,
          updatedAt: session.updated_at || session.created_at,
        },
        records: recordsRes.rows.map((r) => ({
          id: r.id,
          userId: r.user_id,
          name: [r.first_name, r.last_name].filter(Boolean).join(' ').trim() || r.email,
          email: r.email,
          regNo: r.reg_no || '',
          domain: r.domain || '',
          status: r.status,
          nightSlipMissed: Boolean(r.night_slip_missed),
          markedBy: r.marked_by || null,
          markedByName: r.marked_by_name || r.marked_by_email || '',
          updatedAt: r.updated_at || null,
        })),
      });
    } catch (error) {
      console.error('GET /api/admin/attendance error:', error);
      return res.status(500).json({ error: 'Failed to fetch attendance session' });
    }
  });

  // ── Admin: Autosave / Sync Single Attendance Row ───────────────
  router.patch('/admin/attendance/row', requireAuth, requireAdmin, async (req, res) => {
    const {
      date,
      userId: rawUserId,
      status: rawStatus,
      nightSlipMissed: rawNightSlipMissed,
      hasNightSlip,
      nightSlipPurpose,
    } = req.body ?? {};

    if (!isValidIsoDate(date)) {
      return res.status(400).json({ error: 'Valid date (YYYY-MM-DD) is required' });
    }
    const userId = Number(rawUserId);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: 'Valid member userId is required' });
    }
    const status = String(rawStatus ?? '').trim().toLowerCase();
    if (status !== 'present' && status !== 'absent') {
      return res.status(400).json({ error: 'Status must be present or absent' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const userCheck = await client.query(
        'SELECT id FROM users WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL LIMIT 1',
        [userId]
      );
      if (userCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Active member not found' });
      }

      const existingRes = await client.query(
        'SELECT * FROM attendance_sessions WHERE date = $1::date FOR UPDATE',
        [date]
      );

      let sessionRow;
      if (existingRes.rows.length > 0) {
        sessionRow = existingRes.rows[0];
        const nextHasNightSlip = typeof hasNightSlip === 'boolean' ? hasNightSlip : Boolean(sessionRow.has_night_slip);
        const nextPurpose = nextHasNightSlip
          ? (nightSlipPurpose !== undefined ? String(nightSlipPurpose ?? '').trim() : (sessionRow.night_slip_purpose || ''))
          : null;
        const updatedSession = await client.query(
          `UPDATE attendance_sessions
           SET has_night_slip = $1,
               night_slip_purpose = $2,
               updated_at = NOW()
           WHERE id = $3
           RETURNING id, TO_CHAR(date, 'YYYY-MM-DD') AS date, has_night_slip, night_slip_purpose, created_by, created_at, updated_at`,
          [nextHasNightSlip, nextPurpose || null, sessionRow.id]
        );
        sessionRow = updatedSession.rows[0];
      } else {
        const nextHasNightSlip = Boolean(hasNightSlip);
        const nextPurpose = nextHasNightSlip ? (String(nightSlipPurpose ?? '').trim() || 'Night Slip') : null;
        const insertedSession = await client.query(
          `INSERT INTO attendance_sessions (date, has_night_slip, night_slip_purpose, created_by, updated_at)
           VALUES ($1::date, $2, $3, $4, NOW())
           RETURNING id, TO_CHAR(date, 'YYYY-MM-DD') AS date, has_night_slip, night_slip_purpose, created_by, created_at, updated_at`,
          [date, nextHasNightSlip, nextPurpose, req.currentUser.id]
        );
        sessionRow = insertedSession.rows[0];
      }

      const finalNightSlipMissed = sessionRow.has_night_slip ? Boolean(rawNightSlipMissed) : false;

      const upsertedRes = await client.query(
        `INSERT INTO attendance_records (session_id, user_id, status, night_slip_missed, marked_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (session_id, user_id) DO UPDATE
         SET status = EXCLUDED.status,
             night_slip_missed = EXCLUDED.night_slip_missed,
             marked_by = EXCLUDED.marked_by,
             updated_at = NOW()
         RETURNING id, user_id, status, night_slip_missed, marked_by, updated_at`,
        [sessionRow.id, userId, status, finalNightSlipMissed, req.currentUser.id]
      );

      await client.query('COMMIT');
      const rec = upsertedRes.rows[0];
      return res.json({
        session: {
          id: sessionRow.id,
          date: sessionRow.date,
          hasNightSlip: Boolean(sessionRow.has_night_slip),
          nightSlipPurpose: sessionRow.night_slip_purpose || '',
          updatedAt: sessionRow.updated_at,
        },
        record: {
          id: rec.id,
          userId: rec.user_id,
          status: rec.status,
          nightSlipMissed: Boolean(rec.night_slip_missed),
          markedBy: req.currentUser.id,
          markedByName: req.currentUser.name,
          updatedAt: rec.updated_at,
        },
      });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('PATCH /api/admin/attendance/row error:', error);
      return res.status(500).json({ error: 'Failed to autosave attendance row' });
    } finally {
      client.release();
    }
  });

  // ── Admin: Autosave Bulk Mark All / Metadata ───────────────────
  router.patch('/admin/attendance/bulk', requireAuth, requireAdmin, async (req, res) => {
    const {
      date,
      records,
      hasNightSlip,
      nightSlipPurpose,
    } = req.body ?? {};

    if (!isValidIsoDate(date)) {
      return res.status(400).json({ error: 'Valid date (YYYY-MM-DD) is required' });
    }
    if (!Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ error: 'At least one attendance record is required' });
    }

    const normalized = [];
    const seen = new Set();
    for (const r of records) {
      const userId = Number(r?.userId);
      const status = String(r?.status ?? '').trim().toLowerCase();
      if (!Number.isInteger(userId) || userId <= 0 || seen.has(userId)) {
        return res.status(400).json({ error: 'Invalid or duplicate member in bulk update' });
      }
      if (status !== 'present' && status !== 'absent') {
        return res.status(400).json({ error: 'Status must be present or absent' });
      }
      seen.add(userId);
      normalized.push({ userId, status, nightSlipMissed: Boolean(r?.nightSlipMissed) });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existingRes = await client.query(
        'SELECT * FROM attendance_sessions WHERE date = $1::date FOR UPDATE',
        [date]
      );
      if (existingRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Session does not exist yet for this date' });
      }

      const currentSession = existingRes.rows[0];
      const nextHasNightSlip = typeof hasNightSlip === 'boolean' ? hasNightSlip : Boolean(currentSession.has_night_slip);
      const nextPurpose = nextHasNightSlip
        ? (nightSlipPurpose !== undefined ? String(nightSlipPurpose ?? '').trim() : (currentSession.night_slip_purpose || ''))
        : null;

      const updatedSession = await client.query(
        `UPDATE attendance_sessions
         SET has_night_slip = $1,
             night_slip_purpose = $2,
             updated_at = NOW()
         WHERE id = $3
         RETURNING id, TO_CHAR(date, 'YYYY-MM-DD') AS date, has_night_slip, night_slip_purpose, updated_at`,
        [nextHasNightSlip, nextPurpose || null, currentSession.id]
      );
      const sessionRow = updatedSession.rows[0];

      for (const rec of normalized) {
        await client.query(
          `INSERT INTO attendance_records (session_id, user_id, status, night_slip_missed, marked_by, updated_at)
           VALUES ($1, $2, $3, $4, $5, NOW())
           ON CONFLICT (session_id, user_id) DO UPDATE
           SET status = EXCLUDED.status,
               night_slip_missed = EXCLUDED.night_slip_missed,
               marked_by = EXCLUDED.marked_by,
               updated_at = NOW()`,
          [sessionRow.id, rec.userId, rec.status, nextHasNightSlip ? rec.nightSlipMissed : false, req.currentUser.id]
        );
      }

      await client.query('COMMIT');
      return res.json({
        session: {
          id: sessionRow.id,
          date: sessionRow.date,
          hasNightSlip: Boolean(sessionRow.has_night_slip),
          nightSlipPurpose: sessionRow.night_slip_purpose || '',
          updatedAt: sessionRow.updated_at,
        },
        markedBy: req.currentUser.id,
        markedByName: req.currentUser.name,
        updatedCount: normalized.length,
      });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('PATCH /api/admin/attendance/bulk error:', error);
      return res.status(500).json({ error: 'Failed to bulk autosave attendance' });
    } finally {
      client.release();
    }
  });

  // ── Admin: Save Full Attendance Sheet in One Transaction ───────
  router.post('/admin/attendance', requireAuth, requireAdmin, async (req, res) => {
    const {
      date,
      hasNightSlip = false,
      nightSlipPurpose = '',
      overwrite = false,
      records,
    } = req.body ?? {};

    if (!isValidIsoDate(date)) {
      return res.status(400).json({ error: 'Valid date (YYYY-MM-DD) is required' });
    }
    if (typeof hasNightSlip !== 'boolean') {
      return res.status(400).json({ error: 'hasNightSlip must be a boolean' });
    }

    const cleanPurpose = hasNightSlip ? String(nightSlipPurpose ?? '').trim() : null;
    if (hasNightSlip && !cleanPurpose) {
      return res.status(400).json({ error: 'Night slip purpose is required when night slip is enabled' });
    }

    if (!Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ error: 'At least one attendance record is required' });
    }

    const normalizedRecords = [];
    const seenIds = new Set();
    for (const item of records) {
      const userId = Number(item?.userId);
      const status = String(item?.status ?? '').trim().toLowerCase();
      const nightSlipMissed = hasNightSlip ? Boolean(item?.nightSlipMissed) : false;

      if (!Number.isInteger(userId) || userId <= 0) {
        return res.status(400).json({ error: 'Every attendance row must match a valid member account' });
      }
      if (seenIds.has(userId)) {
        return res.status(400).json({ error: 'Duplicate member found in attendance sheet' });
      }
      if (status !== 'present' && status !== 'absent') {
        return res.status(400).json({ error: 'Status must be present or absent' });
      }
      seenIds.add(userId);
      normalizedRecords.push({ userId, status, nightSlipMissed });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const userIds = normalizedRecords.map((r) => r.userId);
      const usersCheck = await client.query(
        'SELECT id FROM users WHERE id = ANY($1::int[]) AND is_active = TRUE AND deleted_at IS NULL',
        [userIds]
      );
      if (usersCheck.rows.length !== userIds.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'One or more members in the sheet are inactive or do not exist' });
      }

      const existingRes = await client.query(
        'SELECT id FROM attendance_sessions WHERE date = $1::date FOR UPDATE',
        [date]
      );

      let sessionRow;
      const previousRecordsMap = new Map();
      if (existingRes.rows.length > 0) {
        if (!overwrite) {
          await client.query('ROLLBACK');
          return res.status(409).json({
            error: `Attendance record already exists for ${date}. Confirm overwrite to replace it.`,
            code: 'SESSION_EXISTS',
          });
        }
        const existingSessionId = existingRes.rows[0].id;
        const prevRows = await client.query(
          'SELECT user_id, status, night_slip_missed, marked_by FROM attendance_records WHERE session_id = $1',
          [existingSessionId]
        );
        for (const pr of prevRows.rows) {
          previousRecordsMap.set(pr.user_id, pr);
        }

        const updatedSession = await client.query(
          `UPDATE attendance_sessions
           SET has_night_slip = $1,
               night_slip_purpose = $2,
               created_by = $3,
               updated_at = NOW()
           WHERE id = $4
           RETURNING id, TO_CHAR(date, 'YYYY-MM-DD') AS date, has_night_slip, night_slip_purpose, created_by, created_at, updated_at`,
          [hasNightSlip, cleanPurpose, req.currentUser.id, existingSessionId]
        );
        sessionRow = updatedSession.rows[0];
        await client.query('DELETE FROM attendance_records WHERE session_id = $1', [existingSessionId]);
      } else {
        const insertedSession = await client.query(
          `INSERT INTO attendance_sessions (date, has_night_slip, night_slip_purpose, created_by, updated_at)
           VALUES ($1::date, $2, $3, $4, NOW())
           RETURNING id, TO_CHAR(date, 'YYYY-MM-DD') AS date, has_night_slip, night_slip_purpose, created_by, created_at, updated_at`,
          [date, hasNightSlip, cleanPurpose, req.currentUser.id]
        );
        sessionRow = insertedSession.rows[0];
      }

      for (const rec of normalizedRecords) {
        const prev = previousRecordsMap.get(rec.userId);
        const unchanged =
          prev &&
          prev.status === rec.status &&
          Boolean(prev.night_slip_missed) === rec.nightSlipMissed &&
          prev.marked_by;
        const markedBy = unchanged ? prev.marked_by : req.currentUser.id;

        await client.query(
          `INSERT INTO attendance_records (session_id, user_id, status, night_slip_missed, marked_by, updated_at)
           VALUES ($1, $2, $3, $4, $5, NOW())`,
          [sessionRow.id, rec.userId, rec.status, rec.nightSlipMissed, markedBy]
        );
      }

      await client.query('COMMIT');
      return res.status(201).json({
        message: 'Successfully saved in the database',
        session: {
          id: sessionRow.id,
          date: sessionRow.date,
          hasNightSlip: Boolean(sessionRow.has_night_slip),
          nightSlipPurpose: sessionRow.night_slip_purpose || '',
          createdBy: sessionRow.created_by,
          createdAt: sessionRow.created_at,
          updatedAt: sessionRow.updated_at,
        },
        recordCount: normalizedRecords.length,
      });
    } catch (error) {
      await client.query('ROLLBACK');
      console.error('POST /api/admin/attendance error:', error);
      return res.status(500).json({ error: 'Failed to save attendance to the database' });
    } finally {
      client.release();
    }
  });

  return router;
}
