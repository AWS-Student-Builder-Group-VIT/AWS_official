import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import { PGlite } from '@electric-sql/pglite';

import { createMemberAttendanceRouter } from './memberAttendanceRoutes.js';
import { authenticateGoogleIdentity } from './rbac.js';

async function createTestDb() {
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE users (
      id SERIAL PRIMARY KEY,
      first_name VARCHAR(100) NOT NULL,
      last_name VARCHAR(100) NOT NULL DEFAULT '',
      email VARCHAR(255) UNIQUE NOT NULL,
      phone VARCHAR(50),
      password_hash VARCHAR(255),
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  const migration001 = fs.readFileSync(
    path.join(process.cwd(), 'server', 'migrations', '001_roles_members_attendance.sql'),
    'utf8'
  );
  const migration002 = fs.readFileSync(
    path.join(process.cwd(), 'server', 'migrations', '002_add_reg_no_to_users.sql'),
    'utf8'
  );
  const migration003 = fs.readFileSync(
    path.join(process.cwd(), 'server', 'migrations', '003_attendance_marked_by.sql'),
    'utf8'
  );
  await db.exec(migration001);
  await db.exec(migration002);
  await db.exec(migration003);

  let tail = Promise.resolve();
  const query = async (sql, args) => {
    if (args && args.length > 0) return db.query(sql, args);
    if (!sql.includes(';')) return db.query(sql, args);
    const results = await db.exec(sql);
    return results.at(-1) || { rows: [] };
  };

  return {
    db,
    pool: {
      query,
      async connect() {
        const prev = tail;
        let release;
        tail = new Promise((r) => { release = r; });
        await prev;
        return { query, release: () => { if (release) release(); } };
      },
    },
  };
}

async function startTestApp(pool) {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use('/api', createMemberAttendanceRouter(pool));

  const server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('Google RBAC linking, ALLOW_UNKNOWN_EMAILS, and super admin enforcement', async () => {
  const { db, pool } = await createTestDb();
  try {
    // 1. Unknown email blocked when ALLOW_UNKNOWN_EMAILS=false
    await assert.rejects(
      () =>
        authenticateGoogleIdentity({
          pool,
          identity: { email: 'stranger@gmail.com', googleId: 'g-1', name: 'Stranger', givenName: 'Stranger', familyName: '' },
          adminEmailsRaw: 'superadmin@gmail.com',
          allowUnknownRaw: 'false',
        }),
      (err) => err.status === 403 && err.message === "You don't have access. Contact the admin."
    );

    // 2. Super admin allowed even when ALLOW_UNKNOWN_EMAILS=false and case differs
    const superAdmin = await authenticateGoogleIdentity({
      pool,
      identity: { email: 'SuperAdmin@gmail.com', googleId: 'g-super', name: 'Super Admin', givenName: 'Super', familyName: 'Admin' },
      adminEmailsRaw: 'superadmin@gmail.com',
      allowUnknownRaw: 'false',
    });
    assert.equal(superAdmin.role, 'admin');
    assert.equal(superAdmin.is_super_admin, true);
    assert.equal(superAdmin.email, 'superadmin@gmail.com');

    // 3. Unknown email allowed as member when ALLOW_UNKNOWN_EMAILS=true
    const newMember = await authenticateGoogleIdentity({
      pool,
      identity: { email: 'walkin@gmail.com', googleId: 'g-walkin', name: 'Walk In', givenName: 'Walk', familyName: 'In' },
      adminEmailsRaw: 'superadmin@gmail.com',
      allowUnknownRaw: 'true',
    });
    assert.equal(newMember.role, 'member');
    assert.equal(newMember.is_super_admin, false);

    // 4. Pre-registered member links google_id automatically on first sign-in even when ALLOW_UNKNOWN_EMAILS=false
    await pool.query(
      `INSERT INTO users (first_name, last_name, email, domain, role, is_active)
       VALUES ('Pre', 'Reg', 'prereg@gmail.com', 'Technical', 'member', TRUE)`
    );
    const linked = await authenticateGoogleIdentity({
      pool,
      identity: { email: 'PreReg@gmail.com', googleId: 'g-prereg', name: 'Pre Reg', givenName: 'Pre', familyName: 'Reg' },
      adminEmailsRaw: 'superadmin@gmail.com',
      allowUnknownRaw: 'false',
    });
    assert.equal(linked.domain, 'Technical');
    assert.equal(linked.google_id, 'g-prereg');
    assert.equal(linked.role, 'member');
  } finally {
    await db.close();
  }
});

test('RBAC endpoints: 403 for members, DB-backed immediate role updates, safety rules, and transactional attendance', async () => {
  process.env.JWT_SECRET = 'test-jwt-secret';
  process.env.ADMIN_EMAILS = 'abhishek.kumar529127@gmail.com';

  const { db, pool } = await createTestDb();
  const { baseUrl, close } = await startTestApp(pool);

  try {
    const adminRes = await pool.query(
      `INSERT INTO users (first_name, last_name, email, domain, role, is_active)
       VALUES ('Abhishek', 'Kumar', 'abhishek.kumar529127@gmail.com', 'Technical', 'admin', TRUE)
       RETURNING id`
    );
    const memberRes = await pool.query(
      `INSERT INTO users (first_name, last_name, email, domain, role, is_active)
       VALUES ('Riya', 'Verma', 'riya@gmail.com', 'Design', 'member', TRUE)
       RETURNING id`
    );
    const adminId = adminRes.rows[0].id;
    const memberId = memberRes.rows[0].id;

    const adminToken = jwt.sign({ id: adminId }, process.env.JWT_SECRET);
    const memberToken = jwt.sign({ id: memberId }, process.env.JWT_SECRET);

    // Member cannot call admin endpoints (403)
    const forbiddenMembers = await fetch(`${baseUrl}/api/admin/members`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(forbiddenMembers.status, 403);

    const forbiddenAttendance = await fetch(`${baseUrl}/api/admin/attendance?date=2026-12-01`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(forbiddenAttendance.status, 403);

    // Super admin cannot be demoted or removed
    const demoteSuper = await fetch(`${baseUrl}/api/admin/members/${adminId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'member' }),
    });
    assert.equal(demoteSuper.status, 403);

    const deleteSuper = await fetch(`${baseUrl}/api/admin/members/${adminId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(deleteSuper.status, 403);

    // Promote Riya to admin -> verify role_changes audit log & immediate DB effect without re-login
    const promoteRes = await fetch(`${baseUrl}/api/admin/members/${memberId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'admin', domain: 'Cloud & Design' }),
    });
    assert.equal(promoteRes.status, 200);
    const promotedBody = await promoteRes.json();
    assert.equal(promotedBody.member.role, 'admin');
    assert.equal(promotedBody.member.domain, 'Cloud & Design');

    const roleLog = await pool.query('SELECT * FROM role_changes WHERE target_user_id = $1', [memberId]);
    assert.equal(roleLog.rows.length, 1);
    assert.equal(roleLog.rows[0].old_role, 'member');
    assert.equal(roleLog.rows[0].new_role, 'admin');
    assert.equal(roleLog.rows[0].changed_by, adminId);

    // Riya's OLD JWT immediately works for admin endpoints because role is read from DB
    const memberNowAdmin = await fetch(`${baseUrl}/api/admin/members`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(memberNowAdmin.status, 200);

    // Riya cannot demote herself
    const selfDemote = await fetch(`${baseUrl}/api/admin/members/${memberId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({ role: 'member' }),
    });
    assert.equal(selfDemote.status, 400);

    // Demote Riya back to member via super admin
    const demoteRiya = await fetch(`${baseUrl}/api/admin/members/${memberId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ role: 'member' }),
    });
    assert.equal(demoteRiya.status, 200);

    // Save attendance transactionally
    const saveAtt = await fetch(`${baseUrl}/api/admin/attendance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        date: '2026-12-01',
        hasNightSlip: true,
        nightSlipPurpose: 'Hackathon Setup',
        overwrite: false,
        records: [
          { userId: adminId, status: 'present', nightSlipMissed: false },
          { userId: memberId, status: 'absent', nightSlipMissed: true },
        ],
      }),
    });
    assert.equal(saveAtt.status, 201);

    // Saving same date without overwrite returns 409 SESSION_EXISTS
    const dupAtt = await fetch(`${baseUrl}/api/admin/attendance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        date: '2026-12-01',
        hasNightSlip: false,
        nightSlipPurpose: '',
        overwrite: false,
        records: [{ userId: adminId, status: 'present', nightSlipMissed: false }],
      }),
    });
    assert.equal(dupAtt.status, 409);

    // Member portal (/api/me) only returns Riya's own record
    const meRes = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json();
    assert.equal(meBody.user.id, memberId);
    assert.equal(meBody.summary.totalAbsent, 1);
    assert.equal(meBody.summary.nightSlipsMissed, 1);
    assert.equal(meBody.absentDates[0].date, '2026-12-01');
    assert.equal(meBody.nightSlipsMissed[0].purpose, 'Hackathon Setup');

    // Soft-delete Riya -> attendance history preserved, but login/me denied
    const softDelete = await fetch(`${baseUrl}/api/admin/members/${memberId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(softDelete.status, 200);

    const historyCount = await pool.query('SELECT COUNT(*)::int AS cnt FROM attendance_records WHERE user_id = $1', [memberId]);
    assert.equal(historyCount.rows[0].cnt, 1);

    const deletedMe = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(deletedMe.status, 403);

    // Redirect callback handles form-urlencoded POST cleanly (redirects with #auth_error when credential missing)
    const redirectPost = await fetch(`${baseUrl}/api/auth/google/redirect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: '',
      redirect: 'manual',
    });
    assert.equal(redirectPost.status, 303);
    assert.match(redirectPost.headers.get('location') || '', /^\/login#auth_error=/);

    // Sync-upload auto-creates new members on first upload, and notifies 0 new on repeat upload
    const syncDay1 = await fetch(`${baseUrl}/api/admin/members/sync-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        entries: [
          { name: 'Abhishek Kumar', email: 'abhishek.kumar529127@gmail.com', regNo: '23BCE0001' },
          { name: 'Fresh Joiner', email: 'fresh.joiner@gmail.com', regNo: '23BCE0099', domain: 'Media' },
          { name: 'Name Only Missing', email: '', regNo: '' },
        ],
      }),
    });
    assert.equal(syncDay1.status, 200);
    const day1Body = await syncDay1.json();
    assert.equal(day1Body.createdMembers.length, 1);
    assert.equal(day1Body.createdMembers[0].email, 'fresh.joiner@gmail.com');
    assert.equal(day1Body.createdMembers[0].reg_no, '23BCE0099');
    assert.equal(day1Body.createdMembers[0].role, 'member');
    assert.equal(day1Body.matchedEntries.length, 2);
    assert.equal(day1Body.unmatchedEntries.length, 1);

    // Second daily upload with same members creates 0 new members
    const syncDay2 = await fetch(`${baseUrl}/api/admin/members/sync-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        entries: [
          { name: 'Abhishek Kumar', email: 'abhishek.kumar529127@gmail.com', regNo: '23BCE0001' },
          { name: 'Fresh Joiner', email: 'fresh.joiner@gmail.com', regNo: '23BCE0099', domain: 'Media' },
        ],
      }),
    });
    assert.equal(syncDay2.status, 200);
    const day2Body = await syncDay2.json();
    assert.equal(day2Body.createdMembers.length, 0);
    assert.equal(day2Body.matchedEntries.length, 2);

    // Concurrent multi-admin row autosave tracks individual markedByName without overwriting each other
    const admin2Insert = await pool.query(
      `INSERT INTO users (first_name, last_name, email, role, is_active)
       VALUES ('Ankit', 'Subedi', 'ankit.admin@gmail.com', 'admin', TRUE)
       RETURNING id`
    );
    const admin2Id = admin2Insert.rows[0].id;
    const admin2Token = jwt.sign({ id: admin2Id }, process.env.JWT_SECRET);
    const freshJoinerId = day1Body.createdMembers[0].id;

    // Admin 1 marks adminId present on 2026-12-05
    const row1Res = await fetch(`${baseUrl}/api/admin/attendance/row`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        date: '2026-12-05',
        userId: adminId,
        status: 'present',
        nightSlipMissed: false,
        hasNightSlip: false,
      }),
    });
    assert.equal(row1Res.status, 200);
    const row1Body = await row1Res.json();
    assert.equal(row1Body.record.markedByName, 'Abhishek Kumar');

    // Admin 2 concurrently marks Fresh Joiner absent on 2026-12-05
    const row2Res = await fetch(`${baseUrl}/api/admin/attendance/row`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin2Token}` },
      body: JSON.stringify({
        date: '2026-12-05',
        userId: freshJoinerId,
        status: 'absent',
        nightSlipMissed: false,
        hasNightSlip: false,
      }),
    });
    assert.equal(row2Res.status, 200);
    const row2Body = await row2Res.json();
    assert.equal(row2Body.record.markedByName, 'Ankit Subedi');

    // Both records are synced and show who marked each row
    const syncedSessionRes = await fetch(`${baseUrl}/api/admin/attendance?date=2026-12-05`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(syncedSessionRes.status, 200);
    const syncedSession = await syncedSessionRes.json();
    const recAdmin1 = syncedSession.records.find((r) => r.userId === adminId);
    const recJoiner = syncedSession.records.find((r) => r.userId === freshJoinerId);
    assert.equal(recAdmin1.status, 'present');
    assert.equal(recAdmin1.markedByName, 'Abhishek Kumar');
    assert.equal(recJoiner.status, 'absent');
    assert.equal(recJoiner.markedByName, 'Ankit Subedi');

    // Recent sessions endpoint lists 2026-12-05 with summary counts
    const sessionsRes = await fetch(`${baseUrl}/api/admin/attendance/sessions`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(sessionsRes.status, 200);
    const sessionsBody = await sessionsRes.json();
    const dec5 = sessionsBody.sessions.find((s) => s.date === '2026-12-05');
    assert.ok(dec5);
    assert.equal(dec5.presentCount, 1);
    assert.equal(dec5.absentCount, 1);
  } finally {
    await close();
    await db.close();
  }
});
