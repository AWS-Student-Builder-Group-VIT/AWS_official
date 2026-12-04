import { timingSafeEqual } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';

export function secretMatches(provided, expected) {
  const a = Buffer.from(String(provided ?? ''), 'utf8');
  const b = Buffer.from(String(expected ?? ''), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

let cachedOAuthClient = null;
let cachedClientId = null;

function getGoogleOAuthClient() {
  const clientId = (process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '').trim();
  if (!clientId) {
    throw new Error('GOOGLE_CLIENT_ID is not configured on the server.');
  }
  if (!cachedOAuthClient || cachedClientId !== clientId) {
    cachedOAuthClient = new OAuth2Client(clientId);
    cachedClientId = clientId;
  }
  return { client: cachedOAuthClient, clientId };
}

export function parseAdminEmails(raw = process.env.ADMIN_EMAILS) {
  return new Set(
    String(raw ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function isSuperAdminEmail(email, adminEmailsSet = parseAdminEmails()) {
  const normalized = String(email ?? '').trim().toLowerCase();
  if (!normalized) return false;
  return adminEmailsSet.has(normalized);
}

export function isAllowUnknownEmails(raw = process.env.ALLOW_UNKNOWN_EMAILS) {
  const normalized = String(raw ?? 'true').trim().toLowerCase();
  return normalized !== 'false';
}

export function splitFullName(fullName) {
  const cleaned = String(fullName ?? '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return { firstName: '', lastName: '' };
  const parts = cleaned.split(' ');
  const firstName = parts[0];
  const lastName = parts.slice(1).join(' ');
  return { firstName, lastName };
}

export function combineName(firstName, lastName) {
  return [firstName, lastName]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' ');
}

export function resolveEffectiveRole(row, adminEmailsSet = parseAdminEmails()) {
  if (!row) return 'member';
  if (isSuperAdminEmail(row.email, adminEmailsSet)) return 'admin';
  return row.role === 'admin' ? 'admin' : 'member';
}

export function formatUserRow(row, adminEmailsSet = parseAdminEmails()) {
  const superAdmin = isSuperAdminEmail(row.email, adminEmailsSet);
  return {
    id: row.id,
    first_name: row.first_name || '',
    last_name: row.last_name || '',
    name: combineName(row.first_name, row.last_name) || row.email,
    email: String(row.email || '').toLowerCase(),
    reg_no: row.reg_no || '',
    domain: row.domain || '',
    role: superAdmin ? 'admin' : (row.role === 'admin' ? 'admin' : 'member'),
    is_active: Boolean(row.is_active),
    deleted_at: row.deleted_at || null,
    google_id: row.google_id || null,
    created_at: row.created_at || null,
    is_super_admin: superAdmin,
  };
}

export async function verifyGoogleIdToken(credential) {
  if (!credential || typeof credential !== 'string') {
    const err = new Error('Missing Google credential token.');
    err.status = 400;
    throw err;
  }

  const { client, clientId } = getGoogleOAuthClient();
  let ticket;
  try {
    ticket = await client.verifyIdToken({
      idToken: credential,
      audience: clientId,
    });
  } catch (error) {
    const err = new Error('Invalid or expired Google token.');
    err.status = 401;
    err.cause = error;
    throw err;
  }

  const payload = ticket.getPayload();
  if (!payload || !payload.email || !payload.email_verified) {
    const err = new Error('Google account email is not verified.');
    err.status = 401;
    throw err;
  }

  return {
    email: String(payload.email).trim().toLowerCase(),
    googleId: String(payload.sub || '').trim(),
    name: String(payload.name || '').trim(),
    givenName: String(payload.given_name || '').trim(),
    familyName: String(payload.family_name || '').trim(),
  };
}

export async function authenticateGoogleIdentity({
  pool,
  identity,
  adminEmailsRaw = process.env.ADMIN_EMAILS,
  allowUnknownRaw = process.env.ALLOW_UNKNOWN_EMAILS,
}) {
  const adminEmailsSet = parseAdminEmails(adminEmailsRaw);
  const allowUnknown = isAllowUnknownEmails(allowUnknownRaw);
  const email = String(identity.email || '').trim().toLowerCase();
  const isSuperAdmin = isSuperAdminEmail(email, adminEmailsSet);

  const fallbackSplit = splitFullName(identity.name || email.split('@')[0]);
  const firstName = identity.givenName || fallbackSplit.firstName || 'Member';
  const lastName = identity.familyName || fallbackSplit.lastName || '';

  const existingRes = await pool.query(
    'SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1',
    [email]
  );

  if (existingRes.rows.length > 0) {
    const existing = existingRes.rows[0];

    if (!isSuperAdmin && (!existing.is_active || existing.deleted_at !== null)) {
      const err = new Error("You don't have access. Contact the admin.");
      err.status = 403;
      throw err;
    }

    const nextRole = isSuperAdmin ? 'admin' : existing.role;
    const nextFirstName = String(existing.first_name || '').trim() || firstName;
    const nextLastName = existing.last_name !== null && existing.last_name !== undefined
      ? existing.last_name
      : lastName;
    const nextGoogleId = identity.googleId || existing.google_id || null;

    const updatedRes = await pool.query(
      `UPDATE users
       SET email = $1,
           google_id = COALESCE($2, google_id),
           role = $3,
           first_name = $4,
           last_name = $5,
           is_active = CASE WHEN $6 THEN TRUE ELSE is_active END,
           deleted_at = CASE WHEN $6 THEN NULL ELSE deleted_at END
       WHERE id = $7
       RETURNING *`,
      [email, nextGoogleId, nextRole, nextFirstName, nextLastName, isSuperAdmin, existing.id]
    );

    return formatUserRow(updatedRes.rows[0], adminEmailsSet);
  }

  if (!isSuperAdmin && !allowUnknown) {
    const err = new Error("You don't have access. Contact the admin.");
    err.status = 403;
    throw err;
  }

  const initialRole = isSuperAdmin ? 'admin' : 'member';
  const insertedRes = await pool.query(
    `INSERT INTO users (first_name, last_name, email, role, is_active, google_id)
     VALUES ($1, $2, $3, $4, TRUE, $5)
     RETURNING *`,
    [firstName, lastName, email, initialRole, identity.googleId || null]
  );

  return formatUserRow(insertedRes.rows[0], adminEmailsSet);
}
