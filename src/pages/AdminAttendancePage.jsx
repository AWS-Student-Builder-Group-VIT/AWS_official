import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AdminNav from '../components/AdminNav';
import {
  fetchAdminMembers,
  fetchAttendanceSession,
  saveAttendanceSession,
  syncUploadedMembers,
} from '../utils/auth';
import { parseAttendanceEntries } from '../utils/attendanceParser';

function getTodayIsoDate() {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

export default function AdminAttendancePage() {
  const [date, setDate] = useState(getTodayIsoDate);
  const [hasNightSlip, setHasNightSlip] = useState(false);
  const [nightSlipPurpose, setNightSlipPurpose] = useState('');

  const [activeMembers, setActiveMembers] = useState([]);
  const [loadingMembers, setLoadingMembers] = useState(true);

  const [checkingDate, setCheckingDate] = useState(false);
  const [existingSession, setExistingSession] = useState(null);

  const [rows, setRows] = useState([]);
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [parseError, setParseError] = useState('');
  const [syncingUpload, setSyncingUpload] = useState(false);
  const [uploadSyncNotice, setUploadSyncNotice] = useState(null); // { createdMembers, matchedCount, inactiveSkipped }

  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [overwriteModalOpen, setOverwriteModalOpen] = useState(false);

  const savingRef = useRef(false);
  const fileInputRef = useRef(null);

  // Load all active members for name matching
  useEffect(() => {
    let mounted = true;
    fetchAdminMembers({ status: 'active' }).then((res) => {
      if (!mounted) return;
      setLoadingMembers(false);
      if (res.ok) {
        setActiveMembers(res.members);
      }
    });
    return () => { mounted = false; };
  }, []);

  // Check if an attendance session already exists for the selected date
  const checkExistingForDate = useCallback(async (selectedDate) => {
    if (!selectedDate) return;
    setCheckingDate(true);
    setExistingSession(null);
    const res = await fetchAttendanceSession(selectedDate);
    setCheckingDate(false);
    if (res.ok && res.exists) {
      setExistingSession(res);
    } else {
      setExistingSession(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (!date) return () => { active = false; };
    fetchAttendanceSession(date).then((res) => {
      if (!active) return;
      setCheckingDate(false);
      if (res.ok && res.exists) {
        setExistingSession(res);
      } else {
        setExistingSession(null);
      }
    });
    return () => { active = false; };
  }, [date]);

  const handleLoadExistingIntoEditor = () => {
    if (!existingSession?.session) return;
    setHasNightSlip(Boolean(existingSession.session.hasNightSlip));
    setNightSlipPurpose(existingSession.session.nightSlipPurpose || '');
    setUploadedFileName(`Loaded existing session (${existingSession.session.date})`);
    setParseError('');
    setSaveMessage('');
    setSaveError('');

    const memberById = new Map(activeMembers.map((m) => [m.id, m]));
    const loadedRows = (existingSession.records || []).map((rec, idx) => ({
      rowKey: `existing-${rec.userId}-${idx}`,
      uploadedName: rec.name,
      matchedMember: memberById.get(rec.userId) || {
        id: rec.userId,
        name: rec.name,
        email: rec.email,
        reg_no: rec.regNo || '',
        domain: rec.domain || '',
      },
      status: rec.status === 'absent' ? 'absent' : 'present',
      nightSlipMissed: Boolean(rec.nightSlipMissed),
    }));
    setRows(loadedRows);
  };

  const handleLoadAllMembers = () => {
    setParseError('');
    setSaveMessage('');
    setSaveError('');
    setUploadedFileName('All active members');
    setRows(
      activeMembers.map((member, idx) => ({
        rowKey: `member-${member.id}-${idx}`,
        uploadedName: member.name,
        matchedMember: member,
        status: 'present',
        nightSlipMissed: false,
      }))
    );
  };

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setParseError('');
    setSaveMessage('');
    setSaveError('');
    setUploadSyncNotice(null);

    try {
      const entries = await parseAttendanceEntries(file);
      if (entries.length === 0) {
        setParseError('No member entries were found in the uploaded file.');
        return;
      }

      setSyncingUpload(true);
      const syncRes = await syncUploadedMembers(entries);
      setSyncingUpload(false);

      if (!syncRes.ok) {
        setParseError(syncRes.error || 'Could not match or create members from uploaded file.');
        return;
      }

      const createdMembers = syncRes.createdMembers || [];
      const matchedEntries = syncRes.matchedEntries || [];
      const unmatchedEntries = syncRes.unmatchedEntries || [];
      const inactiveSkipped = syncRes.inactiveSkipped || [];

      if (createdMembers.length > 0) {
        const refreshed = await fetchAdminMembers({ status: 'active' });
        if (refreshed.ok) {
          setActiveMembers(refreshed.members);
        }
      }

      const nextRows = [
        ...matchedEntries.map((item, idx) => ({
          rowKey: `matched-${item.member.id}-${idx}`,
          uploadedName: item.uploadedName,
          matchedMember: item.member,
          isNew: Boolean(item.isNew),
          status: 'present',
          nightSlipMissed: false,
        })),
        ...unmatchedEntries.map((item, idx) => ({
          rowKey: `unmatched-${idx}-${item.uploadedName}`,
          uploadedName: item.uploadedName,
          matchedMember: null,
          isNew: false,
          status: 'present',
          nightSlipMissed: false,
        })),
      ];

      setUploadedFileName(file.name);
      setRows(nextRows);
      setUploadSyncNotice({
        createdMembers,
        matchedCount: matchedEntries.length,
        inactiveSkipped,
      });
    } catch (err) {
      setSyncingUpload(false);
      setParseError(err?.message || 'Could not parse the uploaded file. Please upload a valid .xlsx, .csv, or .txt file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const toggleStatus = (rowKey) => {
    setRows((prev) =>
      prev.map((r) =>
        r.rowKey === rowKey
          ? { ...r, status: r.status === 'present' ? 'absent' : 'present' }
          : r
      )
    );
  };

  const toggleNightSlipMissed = (rowKey) => {
    setRows((prev) =>
      prev.map((r) =>
        r.rowKey === rowKey ? { ...r, nightSlipMissed: !r.nightSlipMissed } : r
      )
    );
  };

  const markAllStatus = (status) => {
    setRows((prev) => prev.map((r) => ({ ...r, status })));
  };

  const markAllNightSlipMissed = (missed) => {
    setRows((prev) => prev.map((r) => ({ ...r, nightSlipMissed: missed })));
  };

  const mapUnmatchedRow = (rowKey, memberIdStr) => {
    const memberId = Number(memberIdStr);
    const chosen = activeMembers.find((m) => m.id === memberId) || null;
    setRows((prev) =>
      prev.map((r) => (r.rowKey === rowKey ? { ...r, matchedMember: chosen } : r))
    );
  };

  const removeRow = (rowKey) => {
    setRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
  };

  const unmatchedRows = useMemo(
    () => rows.filter((r) => !r.matchedMember),
    [rows]
  );

  const duplicateMemberIds = useMemo(() => {
    const counts = new Map();
    for (const r of rows) {
      if (r.matchedMember?.id) {
        counts.set(r.matchedMember.id, (counts.get(r.matchedMember.id) || 0) + 1);
      }
    }
    return new Set([...counts.entries()].filter(([, c]) => c > 1).map(([id]) => id));
  }, [rows]);

  const summary = useMemo(() => {
    let present = 0;
    let absent = 0;
    let nightSlipMissed = 0;
    for (const r of rows) {
      if (r.status === 'present') present += 1;
      else absent += 1;
      if (hasNightSlip && r.nightSlipMissed) nightSlipMissed += 1;
    }
    return { total: rows.length, present, absent, nightSlipMissed };
  }, [rows, hasNightSlip]);

  const submitToServer = async (overwrite = false) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    setSaveError('');
    setSaveMessage('');
    setOverwriteModalOpen(false);

    const payload = {
      date,
      hasNightSlip,
      nightSlipPurpose: hasNightSlip ? nightSlipPurpose.trim() : '',
      overwrite,
      records: rows.map((r) => ({
        userId: r.matchedMember.id,
        status: r.status,
        nightSlipMissed: hasNightSlip ? Boolean(r.nightSlipMissed) : false,
      })),
    };

    const res = await saveAttendanceSession(payload);
    savingRef.current = false;
    setIsSaving(false);

    if (res.ok) {
      setSaveMessage('Successfully saved in the database');
      checkExistingForDate(date);
      return;
    }

    if (res.status === 409 && res.data?.code === 'SESSION_EXISTS') {
      setOverwriteModalOpen(true);
      return;
    }

    setSaveError(res.error || 'Failed to save attendance to the database.');
  };

  const handleSaveClick = () => {
    setSaveError('');
    setSaveMessage('');

    if (!date) {
      setSaveError('Please select an attendance date.');
      return;
    }
    if (hasNightSlip && !nightSlipPurpose.trim()) {
      setSaveError('Please enter the purpose of the night slip.');
      return;
    }
    if (rows.length === 0) {
      setSaveError('Please upload an attendance file or load members first.');
      return;
    }
    if (unmatchedRows.length > 0) {
      setSaveError(`Please resolve ${unmatchedRows.length} unmatched name(s) before saving.`);
      return;
    }
    if (duplicateMemberIds.size > 0) {
      setSaveError('Duplicate members detected in the sheet. Remove or fix duplicate rows before saving.');
      return;
    }

    if (existingSession?.exists) {
      setOverwriteModalOpen(true);
      return;
    }

    submitToServer(false);
  };

  const usedMemberIds = useMemo(() => {
    const ids = new Set();
    for (const r of rows) {
      if (r.matchedMember?.id) ids.add(r.matchedMember.id);
    }
    return ids;
  }, [rows]);

  return (
    <div
      className="min-h-screen bg-[#0A0C10] text-white"
      style={{
        backgroundImage:
          'linear-gradient(to right,rgba(255,255,255,0.03) 1px,transparent 1px),linear-gradient(to bottom,rgba(255,255,255,0.03) 1px,transparent 1px)',
        backgroundSize: '80px 80px',
      }}
    >
      <AdminNav />

      {/* Saving Preloader Overlay */}
      {isSaving && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-[#111318] border border-[#FF9900]/40 rounded-xl p-8 max-w-sm w-full text-center space-y-4 shadow-2xl">
            <div className="mx-auto h-10 w-10 rounded-full border-2 border-white/15 border-t-[#FF9900] animate-spin" />
            <p className="font-mono text-sm text-[#FF9900] font-semibold">
              Saving data to the database...
            </p>
          </div>
        </div>
      )}

      {/* Overwrite Confirmation Modal */}
      {overwriteModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#111318] border border-amber-500/40 rounded-xl p-6 max-w-md w-full space-y-4 shadow-2xl">
            <div className="flex items-center gap-2 text-amber-400">
              <span className="material-symbols-outlined">warning</span>
              <h3 className="font-mono text-base font-bold uppercase tracking-wider">
                Overwrite Existing Record?
              </h3>
            </div>
            <p className="text-sm text-white/80 leading-relaxed">
              An attendance record already exists for <strong className="text-white">{date}</strong>. Do you want to overwrite it with this sheet?
            </p>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => submitToServer(true)}
                className="flex-1 bg-[#FF9900] text-[#111] font-mono text-xs font-bold py-2.5 rounded-lg uppercase tracking-widest hover:bg-[#ffaa22] cursor-pointer"
              >
                Overwrite &amp; Save
              </button>
              <button
                type="button"
                onClick={() => setOverwriteModalOpen(false)}
                className="flex-1 bg-white/5 border border-white/15 text-white font-mono text-xs py-2.5 rounded-lg uppercase tracking-widest hover:bg-white/10 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FF9900]">
              Admin Attendance Sheet
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-white mt-1">
              Record Club Attendance
            </h1>
          </div>
          {loadingMembers && (
            <span className="font-mono text-xs text-[#dbc2ad]">Loading member directory…</span>
          )}
        </div>

        {/* Step 1 & 2: Date + Night Slip Info + File Upload */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Date & Existing Check */}
          <div className="border border-white/10 bg-[#111318]/90 rounded-xl p-5 space-y-4">
            <label className="block">
              <span className="font-mono text-[11px] uppercase tracking-widest text-[#dbc2ad] block mb-2">
                1. Attendance Date
              </span>
              <input
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setCheckingDate(true);
                  setExistingSession(null);
                  setSaveMessage('');
                  setSaveError('');
                }}
                className="w-full bg-white/5 border border-white/15 rounded-lg px-4 py-2.5 font-mono text-sm text-white focus:outline-none focus:border-[#FF9900]"
              />
            </label>

            {checkingDate && (
              <p className="font-mono text-xs text-white/50">Checking date for existing records…</p>
            )}

            {existingSession?.exists && (
              <div className="border border-amber-500/35 bg-amber-500/10 rounded-lg p-3.5 space-y-2.5">
                <p className="font-mono text-xs text-amber-300">
                  Existing attendance record found for <strong>{date}</strong> ({existingSession.records.length} members).
                </p>
                <button
                  type="button"
                  onClick={handleLoadExistingIntoEditor}
                  className="w-full bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-mono text-[11px] uppercase tracking-wider py-2 rounded-md cursor-pointer transition-colors"
                >
                  Load Existing Sheet
                </button>
              </div>
            )}
          </div>

          {/* Night Slip Info */}
          <div className="border border-white/10 bg-[#111318]/90 rounded-xl p-5 space-y-4">
            <span className="font-mono text-[11px] uppercase tracking-widest text-[#dbc2ad] block">
              2. Night Slip Info
            </span>

            <label className="flex items-center justify-between gap-3 bg-white/5 border border-white/10 rounded-lg px-4 py-3 cursor-pointer">
              <div>
                <span className="text-sm font-medium text-white block">Has Night Slip?</span>
                <span className="font-mono text-[11px] text-white/50">
                  Track night slip misses for this date
                </span>
              </div>
              <input
                type="checkbox"
                checked={hasNightSlip}
                onChange={(e) => setHasNightSlip(e.target.checked)}
                className="h-5 w-5 accent-[#FF9900] cursor-pointer"
              />
            </label>

            {hasNightSlip && (
              <div>
                <label className="font-mono text-[11px] uppercase tracking-widest text-[#dbc2ad] block mb-1.5">
                  Night Slip Purpose
                </label>
                <input
                  type="text"
                  value={nightSlipPurpose}
                  onChange={(e) => setNightSlipPurpose(e.target.value)}
                  placeholder="e.g. Cloud Lab Prep / Hackathon Overnight"
                  className="w-full bg-white/5 border border-white/15 rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF9900] placeholder-white/30"
                />
              </div>
            )}
          </div>

          {/* File Upload */}
          <div className="border border-white/10 bg-[#111318]/90 rounded-xl p-5 space-y-4">
            <span className="font-mono text-[11px] uppercase tracking-widest text-[#dbc2ad] block">
              3. Upload Member Names
            </span>

            <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-white/25 hover:border-[#FF9900] bg-white/[0.02] hover:bg-[#FF9900]/5 rounded-lg p-5 cursor-pointer transition-colors text-center">
              <span className="material-symbols-outlined text-2xl text-[#FF9900]">upload_file</span>
              <span className="text-sm font-medium text-white">
                {syncingUpload ? 'Syncing members with database...' : 'Upload .xlsx, .csv, or .txt file'}
              </span>
              <span className="font-mono text-[11px] text-white/50">
                {uploadedFileName
                  ? `Loaded: ${uploadedFileName}`
                  : 'Include Reg No, Email & Name to auto-register new members'}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.txt"
                disabled={syncingUpload}
                onChange={handleFileChange}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={handleLoadAllMembers}
              disabled={loadingMembers || activeMembers.length === 0}
              className="w-full bg-white/5 hover:bg-white/10 border border-white/15 text-[#dbc2ad] hover:text-white font-mono text-xs py-2 rounded-lg uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-40"
            >
              Or Load All Active Members ({activeMembers.length})
            </button>

            {parseError && (
              <p className="font-mono text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg p-3">
                {parseError}
              </p>
            )}
          </div>
        </section>

        {/* Auto-Created New Members Notification */}
        {uploadSyncNotice && (
          <section
            className={`border rounded-xl p-5 space-y-3 ${
              uploadSyncNotice.createdMembers.length > 0
                ? 'border-[#FF9900]/45 bg-[#FF9900]/10'
                : 'border-emerald-500/35 bg-emerald-500/10'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={`material-symbols-outlined ${
                    uploadSyncNotice.createdMembers.length > 0 ? 'text-[#FF9900]' : 'text-emerald-300'
                  }`}
                >
                  {uploadSyncNotice.createdMembers.length > 0 ? 'person_add' : 'how_to_reg'}
                </span>
                <h2 className="font-mono text-sm font-bold text-white">
                  {uploadSyncNotice.createdMembers.length > 0
                    ? `New member(s) detected: ${uploadSyncNotice.createdMembers.length} member account(s) auto-created with role "member"`
                    : `All ${uploadSyncNotice.matchedCount} uploaded member(s) matched existing accounts (0 new members)`}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setUploadSyncNotice(null)}
                className="font-mono text-xs text-white/60 hover:text-white cursor-pointer"
              >
                Dismiss
              </button>
            </div>

            {uploadSyncNotice.createdMembers.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {uploadSyncNotice.createdMembers.map((m) => (
                  <span
                    key={m.id}
                    className="inline-flex items-center gap-2 bg-[#111318] border border-[#FF9900]/35 px-3 py-1.5 rounded-lg font-mono text-xs text-white"
                  >
                    <span className="text-[#FF9900] font-semibold">{m.name}</span>
                    {m.reg_no && <span className="text-white/60">({m.reg_no})</span>}
                    <span className="text-white/50">{m.email}</span>
                  </span>
                ))}
              </div>
            )}

            {uploadSyncNotice.inactiveSkipped.length > 0 && (
              <p className="font-mono text-xs text-amber-300">
                Skipped {uploadSyncNotice.inactiveSkipped.length} deactivated member(s):{' '}
                {uploadSyncNotice.inactiveSkipped.map((s) => s.email || s.name).join(', ')}
              </p>
            )}
          </section>
        )}

        {/* Unmatched Names Resolution Panel */}
        {unmatchedRows.length > 0 && (
          <section className="border border-red-500/40 bg-red-500/10 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-red-300">
                <span className="material-symbols-outlined">person_off</span>
                <h2 className="font-mono text-sm font-bold uppercase tracking-wider">
                  Unmatched Names ({unmatchedRows.length}) — Fix Before Saving
                </h2>
              </div>
              <p className="font-mono text-xs text-red-200/80">
                Map each uploaded name to an active member account or remove the row.
              </p>
            </div>

            <div className="space-y-2.5">
              {unmatchedRows.map((row) => (
                <div
                  key={row.rowKey}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#111318]/90 border border-red-500/25 rounded-lg p-3"
                >
                  <div>
                    <p className="text-sm font-medium text-white">{row.uploadedName}</p>
                    <p className="font-mono text-[11px] text-red-300">No exact member match found</p>
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      value=""
                      onChange={(e) => mapUnmatchedRow(row.rowKey, e.target.value)}
                      className="bg-[#0A0C10] border border-white/20 rounded-md px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#FF9900]"
                    >
                      <option value="">Select existing member…</option>
                      {activeMembers.map((m) => (
                        <option key={m.id} value={m.id} disabled={usedMemberIds.has(m.id)}>
                          {m.name} ({m.email}){usedMemberIds.has(m.id) ? ' [Already in sheet]' : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => removeRow(row.rowKey)}
                      className="px-3 py-2 rounded-md border border-red-500/30 text-red-300 hover:bg-red-500/20 font-mono text-xs cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Save Status Banners */}
        {saveMessage && (
          <div className="border border-emerald-500/40 bg-emerald-500/10 rounded-xl p-4 flex items-center gap-3 text-emerald-300">
            <span className="material-symbols-outlined">check_circle</span>
            <p className="font-mono text-sm font-semibold">{saveMessage}</p>
          </div>
        )}

        {saveError && (
          <div className="border border-red-500/40 bg-red-500/10 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-red-300">
            <div className="flex items-center gap-2.5">
              <span className="material-symbols-outlined">error</span>
              <p className="font-mono text-sm">{saveError}</p>
            </div>
            <button
              type="button"
              onClick={() => submitToServer(Boolean(existingSession?.exists))}
              disabled={isSaving || unmatchedRows.length > 0 || duplicateMemberIds.size > 0 || rows.length === 0}
              className="bg-red-500/20 hover:bg-red-500/30 border border-red-400/40 text-red-200 font-mono text-xs uppercase tracking-wider px-4 py-2 rounded-md cursor-pointer disabled:opacity-40"
            >
              Retry
            </button>
          </div>
        )}

        {/* Attendance Sheet Table */}
        <section className="border border-white/10 bg-[#111318]/90 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-white/10 bg-white/[0.03] flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
              <span className="text-white font-semibold">Sheet ({summary.total})</span>
              <span className="px-2.5 py-1 rounded bg-emerald-500/15 text-emerald-300">
                Present: {summary.present}
              </span>
              <span className="px-2.5 py-1 rounded bg-red-500/15 text-red-300">
                Absent: {summary.absent}
              </span>
              {hasNightSlip && (
                <span className="px-2.5 py-1 rounded bg-amber-500/15 text-amber-300">
                  Night Slip Missed: {summary.nightSlipMissed}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => markAllStatus('present')}
                disabled={rows.length === 0}
                className="bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 font-mono text-xs px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-40"
              >
                Mark all present
              </button>
              <button
                type="button"
                onClick={() => markAllStatus('absent')}
                disabled={rows.length === 0}
                className="bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-300 font-mono text-xs px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-40"
              >
                Mark all absent
              </button>
              {hasNightSlip && (
                <>
                  <button
                    type="button"
                    onClick={() => markAllNightSlipMissed(true)}
                    disabled={rows.length === 0}
                    className="bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 font-mono text-xs px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-40"
                  >
                    Mark all NS missed
                  </button>
                  <button
                    type="button"
                    onClick={() => markAllNightSlipMissed(false)}
                    disabled={rows.length === 0}
                    className="bg-white/5 hover:bg-white/10 border border-white/15 text-white/70 font-mono text-xs px-3 py-1.5 rounded-md cursor-pointer disabled:opacity-40"
                  >
                    Clear NS
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleSaveClick}
                disabled={isSaving || rows.length === 0 || unmatchedRows.length > 0 || duplicateMemberIds.size > 0}
                className="bg-[#FF9900] hover:bg-[#ffaa22] text-[#111] font-mono text-xs font-bold uppercase tracking-widest px-5 py-2 rounded-md cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {isSaving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>

          {rows.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <p className="font-mono text-sm text-white/60">
                Upload an Excel/CSV/TXT file of names or load all active members to start taking attendance.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/10 bg-white/[0.02] font-mono text-[10px] uppercase tracking-widest text-[#dbc2ad]">
                    <th className="py-3 px-4">#</th>
                    <th className="py-3 px-4">Member</th>
                    <th className="py-3 px-4">Reg No</th>
                    <th className="py-3 px-4">Domain</th>
                    <th className="py-3 px-4">Attendance (Present / Absent)</th>
                    {hasNightSlip && <th className="py-3 px-4">Night Slip Missed</th>}
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {rows.map((row, index) => {
                    const isPresent = row.status === 'present';
                    const isDuplicate = row.matchedMember && duplicateMemberIds.has(row.matchedMember.id);
                    return (
                      <tr
                        key={row.rowKey}
                        className={`hover:bg-white/[0.02] ${
                          !row.matchedMember || isDuplicate ? 'bg-red-500/[0.06]' : ''
                        }`}
                      >
                        <td className="py-3 px-4 font-mono text-xs text-white/45">{index + 1}</td>
                        <td className="py-3 px-4">
                          {row.matchedMember ? (
                            <div>
                              <p className="text-sm font-medium text-white">
                                {row.matchedMember.name}
                                {row.isNew && (
                                  <span className="ml-2 font-mono text-[10px] uppercase text-[#FF9900] bg-[#FF9900]/15 border border-[#FF9900]/35 px-1.5 py-0.5 rounded">
                                    New Member
                                  </span>
                                )}
                                {isDuplicate && (
                                  <span className="ml-2 font-mono text-[10px] text-red-300 bg-red-500/20 px-1.5 py-0.5 rounded">
                                    Duplicate
                                  </span>
                                )}
                              </p>
                              <p className="font-mono text-[11px] text-white/50">
                                {row.matchedMember.email}
                                {row.uploadedName.toLowerCase() !== row.matchedMember.name.toLowerCase() && (
                                  <span className="ml-2 text-[#FF9900]">
                                    (Uploaded: {row.uploadedName})
                                  </span>
                                )}
                              </p>
                            </div>
                          ) : (
                            <div>
                              <p className="text-sm font-medium text-red-300">{row.uploadedName}</p>
                              <p className="font-mono text-[11px] text-red-400">Unmatched</p>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-white/75">
                          {row.matchedMember?.reg_no || '—'}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-[#dbc2ad]">
                          {row.matchedMember?.domain || '—'}
                        </td>
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={isPresent}
                            onClick={() => toggleStatus(row.rowKey)}
                            className={`inline-flex items-center gap-2.5 px-2.5 py-1.5 rounded-full border transition-colors cursor-pointer ${
                              isPresent
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                : 'bg-red-500/15 border-red-500/40 text-red-300'
                            }`}
                          >
                            <span
                              className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
                                isPresent ? 'bg-emerald-500' : 'bg-red-500'
                              }`}
                            >
                              <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                                  isPresent ? 'translate-x-4.5 ml-0.5' : 'translate-x-0.5'
                                }`}
                              />
                            </span>
                            <span className="font-mono text-xs font-semibold uppercase tracking-wider w-14 text-left">
                              {isPresent ? 'Present' : 'Absent'}
                            </span>
                          </button>
                        </td>
                        {hasNightSlip && (
                          <td className="py-3 px-4">
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={row.nightSlipMissed}
                                onChange={() => toggleNightSlipMissed(row.rowKey)}
                                className="h-4 w-4 accent-amber-500 cursor-pointer"
                              />
                              <span
                                className={`font-mono text-xs ${
                                  row.nightSlipMissed ? 'text-amber-300 font-semibold' : 'text-white/50'
                                }`}
                              >
                                {row.nightSlipMissed ? 'Missed' : 'Submitted'}
                              </span>
                            </label>
                          </td>
                        )}
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => removeRow(row.rowKey)}
                            className="font-mono text-xs text-white/50 hover:text-red-300 cursor-pointer"
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
