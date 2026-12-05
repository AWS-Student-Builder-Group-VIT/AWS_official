import { useEffect, useMemo, useState } from 'react';
import { fetchAttendanceSession } from '../utils/auth';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function getCurrentMonthKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function shiftMonth(monthKey, delta) {
  const [yStr, mStr] = monthKey.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(monthKey) {
  const [yStr, mStr] = monthKey.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1, 1);
  return d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

function formatDateHeading(isoDate) {
  if (!isoDate) return '';
  const d = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export default function AttendanceCalendarSection({
  sessions,
  loadingSessions,
  onRefreshSessions,
  onOpenDateInEditor,
}) {
  const [calendarMonth, setCalendarMonth] = useState(getCurrentMonthKey);
  const [selectedDate, setSelectedDate] = useState('');
  const [detailState, setDetailState] = useState({
    date: '',
    loading: false,
    data: null,
    error: '',
  });
  const [historySearch, setHistorySearch] = useState('');

  const sessionByDate = useMemo(() => {
    const map = new Map();
    for (const s of sessions || []) {
      map.set(s.date, s);
    }
    return map;
  }, [sessions]);

  const activeSelectedDate = useMemo(() => {
    if (selectedDate) return selectedDate;
    return sessions?.[0]?.date || '';
  }, [selectedDate, sessions]);

  useEffect(() => {
    let active = true;
    if (!activeSelectedDate) return () => { active = false; };

    fetchAttendanceSession(activeSelectedDate).then((res) => {
      if (!active) return;
      if (!res.ok) {
        setDetailState({
          date: activeSelectedDate,
          loading: false,
          data: null,
          error: res.error || 'Failed to load attendance record',
        });
        return;
      }
      setDetailState({
        date: activeSelectedDate,
        loading: false,
        data: res,
        error: '',
      });
    });

    return () => { active = false; };
  }, [activeSelectedDate]);

  const handleSelectDate = (isoDate) => {
    setSelectedDate(isoDate);
    setHistorySearch('');
    setDetailState({
      date: isoDate,
      loading: true,
      data: null,
      error: '',
    });
  };

  const calendarCells = useMemo(() => {
    const [yStr, mStr] = calendarMonth.split('-');
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    const firstWeekday = new Date(year, monthIdx, 1).getDay();
    const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();

    const cells = [];
    for (let i = 0; i < firstWeekday; i += 1) {
      cells.push({ key: `pad-${i}`, day: null, iso: '' });
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      cells.push({
        key: iso,
        day,
        iso,
        session: sessionByDate.get(iso) || null,
      });
    }
    return cells;
  }, [calendarMonth, sessionByDate]);

  const isCurrentDetailLoading =
    Boolean(activeSelectedDate) && (detailState.loading || detailState.date !== activeSelectedDate);

  const filteredDetailRecords = useMemo(() => {
    const records = detailState.data?.records || [];
    const q = historySearch.trim().toLowerCase();
    if (!q) return records;
    return records.filter(
      (r) =>
        (r.name || '').toLowerCase().includes(q) ||
        (r.regNo || '').toLowerCase().includes(q) ||
        (r.email || '').toLowerCase().includes(q)
    );
  }, [detailState.data, historySearch]);

  return (
    <section className="border border-white/10 bg-[#111318]/90 rounded-xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FF9900]">
            Attendance Calendar &amp; Recent History
          </p>
          <h2 className="text-xl font-bold text-white mt-0.5">
            Browse Past &amp; Recent Date Records
          </h2>
        </div>

        <button
          type="button"
          onClick={onRefreshSessions}
          disabled={loadingSessions}
          className="font-mono text-xs text-[#dbc2ad] hover:text-white border border-white/15 px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
        >
          <span className="material-symbols-outlined text-sm">refresh</span>
          Refresh Dates
        </button>
      </div>

      {/* Recent Date Chips */}
      {sessions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-widest text-white/50 mr-1">
            Recent:
          </span>
          {sessions.slice(0, 8).map((s) => {
            const isSelected = activeSelectedDate === s.date;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setCalendarMonth(s.date.slice(0, 7));
                  handleSelectDate(s.date);
                }}
                className={`px-3 py-1.5 rounded-lg border font-mono text-xs transition-colors cursor-pointer flex items-center gap-2 ${
                  isSelected
                    ? 'bg-[#FF9900] text-[#111] border-[#FF9900] font-bold'
                    : 'bg-white/5 border-white/10 text-[#dbc2ad] hover:text-white hover:border-white/25'
                }`}
              >
                <span>{s.date}</span>
                <span className={`text-[10px] ${isSelected ? 'text-[#111]/80' : 'text-emerald-300'}`}>
                  {s.presentCount}/{s.totalCount}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-6">
        {/* Month Calendar */}
        <div className="border border-white/10 bg-[#0A0C10]/80 rounded-xl p-4 space-y-3 h-fit">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setCalendarMonth((m) => shiftMonth(m, -1))}
              className="p-1.5 rounded-md border border-white/10 text-[#dbc2ad] hover:text-white hover:bg-white/5 cursor-pointer"
              aria-label="Previous month"
            >
              <span className="material-symbols-outlined text-base">chevron_left</span>
            </button>
            <span className="font-mono text-sm font-semibold text-white">
              {formatMonthLabel(calendarMonth)}
            </span>
            <button
              type="button"
              onClick={() => setCalendarMonth((m) => shiftMonth(m, 1))}
              className="p-1.5 rounded-md border border-white/10 text-[#dbc2ad] hover:text-white hover:bg-white/5 cursor-pointer"
              aria-label="Next month"
            >
              <span className="material-symbols-outlined text-base">chevron_right</span>
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center font-mono text-[10px] uppercase text-white/45 pt-1">
            {WEEKDAYS.map((wd) => (
              <div key={wd} className="py-1">{wd}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((cell) => {
              if (!cell.day) {
                return <div key={cell.key} className="h-10" />;
              }
              const isSelected = activeSelectedDate === cell.iso;
              const hasSession = Boolean(cell.session);
              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => handleSelectDate(cell.iso)}
                  className={`h-10 rounded-lg border flex flex-col items-center justify-center transition-all cursor-pointer relative ${
                    isSelected
                      ? 'bg-[#FF9900] text-[#111] border-[#FF9900] font-bold'
                      : hasSession
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200 hover:bg-emerald-500/25'
                        : 'bg-white/[0.02] border-white/5 text-white/65 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="font-mono text-xs leading-none">{cell.day}</span>
                  {hasSession && (
                    <span
                      className={`mt-1 h-1.5 w-1.5 rounded-full ${
                        isSelected ? 'bg-[#111]' : 'bg-emerald-400'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-white/10 flex items-center justify-between font-mono text-[10px] text-white/50">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Attendance recorded
            </span>
            <span>Click any date</span>
          </div>
        </div>

        {/* Selected Date Attendance Record Viewer */}
        <div className="border border-white/10 bg-[#0A0C10]/80 rounded-xl overflow-hidden flex flex-col">
          {!activeSelectedDate ? (
            <div className="p-10 text-center font-mono text-sm text-white/50">
              No attendance sessions recorded yet. Select any date on the calendar to inspect records.
            </div>
          ) : isCurrentDetailLoading ? (
            <div className="p-10 text-center font-mono text-sm text-[#FF9900]">
              Loading attendance for {activeSelectedDate}...
            </div>
          ) : detailState.error ? (
            <div className="p-10 text-center font-mono text-sm text-red-300">
              {detailState.error}
            </div>
          ) : !detailState.data?.exists ? (
            <div className="p-10 text-center space-y-3">
              <p className="font-mono text-sm text-white/70">
                No attendance record found for <strong className="text-white">{formatDateHeading(activeSelectedDate)}</strong>.
              </p>
              <button
                type="button"
                onClick={() => onOpenDateInEditor(activeSelectedDate, null)}
                className="bg-[#FF9900] text-[#111] font-mono text-xs font-bold uppercase tracking-wider px-4 py-2 rounded-lg cursor-pointer hover:bg-[#ffaa22]"
              >
                Mark Attendance for {activeSelectedDate}
              </button>
            </div>
          ) : (
            <>
              <div className="px-5 py-4 border-b border-white/10 bg-white/[0.03] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-mono text-sm font-bold text-white">
                    {formatDateHeading(detailState.data.session.date)}
                  </h3>
                  <p className="font-mono text-[11px] text-white/55 mt-0.5">
                    {detailState.data.session.hasNightSlip
                      ? `Night Slip: ${detailState.data.session.nightSlipPurpose || 'Yes'}`
                      : 'No night slip'}
                    {detailState.data.session.createdByName
                      ? ` · Created by ${detailState.data.session.createdByName}`
                      : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Filter by name or reg no..."
                    className="bg-white/5 border border-white/15 rounded-md px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#FF9900] placeholder-white/35"
                  />
                  <button
                    type="button"
                    onClick={() => onOpenDateInEditor(detailState.data.session.date, detailState.data)}
                    className="bg-[#FF9900] text-[#111] font-mono text-xs font-bold uppercase tracking-wider px-3.5 py-1.5 rounded-md cursor-pointer hover:bg-[#ffaa22]"
                  >
                    Open in Editor
                  </button>
                </div>
              </div>

              <div className="max-h-[420px] md:max-h-[340px] overflow-y-auto">
                {/* Mobile Card List */}
                <div className="md:hidden divide-y divide-white/10">
                  {filteredDetailRecords.map((rec) => (
                    <div key={rec.userId} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-white truncate">{rec.name}</p>
                          <p className="font-mono text-[11px] text-white/50 break-all">{rec.email}</p>
                        </div>
                        <span
                          className={`shrink-0 font-mono text-[10px] uppercase px-2 py-0.5 rounded border ${
                            rec.status === 'present'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                              : 'bg-red-500/15 text-red-300 border-red-500/35'
                          }`}
                        >
                          {rec.status}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="text-white/70">Reg: {rec.regNo || '—'}</span>
                        <span className="text-[#dbc2ad]">
                          {rec.markedByName ? `Marked by ${rec.markedByName}` : '—'}
                        </span>
                      </div>

                      {detailState.data.session.hasNightSlip && rec.nightSlipMissed && (
                        <span className="inline-block font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35">
                          Night Slip Missed
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                {/* Desktop Table */}
                <table className="hidden md:table w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/10 bg-white/[0.02] font-mono text-[10px] uppercase tracking-widest text-[#dbc2ad]">
                      <th className="py-2.5 px-4">Member</th>
                      <th className="py-2.5 px-4">Reg No</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4">Marked By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {filteredDetailRecords.map((rec) => (
                      <tr key={rec.userId} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-4">
                          <p className="text-xs font-medium text-white">{rec.name}</p>
                          <p className="font-mono text-[10px] text-white/45">{rec.email}</p>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-white/75">
                          {rec.regNo || '—'}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded border ${
                                rec.status === 'present'
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                  : 'bg-red-500/15 text-red-300 border-red-500/35'
                              }`}
                            >
                              {rec.status}
                            </span>
                            {detailState.data.session.hasNightSlip && rec.nightSlipMissed && (
                              <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35">
                                NS Missed
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-[#dbc2ad]">
                          {rec.markedByName || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
