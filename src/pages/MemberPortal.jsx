import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { fetchMe, logout } from '../utils/auth';
import awsIcon from '../assets/aws_icon.jpeg';

function formatDisplayDate(isoDate) {
  if (!isoDate) return '—';
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export default function MemberPortal() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [portalData, setPortalData] = useState(null);

  const loadPortal = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await fetchMe();
    setLoading(false);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        navigate('/login', { replace: true, state: { authError: res.error } });
        return;
      }
      setError(res.error || 'Failed to load portal data');
      return;
    }
    setPortalData(res);
  }, [navigate]);

  useEffect(() => {
    let active = true;
    fetchMe().then((res) => {
      if (!active) return;
      setLoading(false);
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          navigate('/login', { replace: true, state: { authError: res.error } });
          return;
        }
        setError(res.error || 'Failed to load portal data');
        return;
      }
      setPortalData(res);
    });
    return () => { active = false; };
  }, [navigate]);

  const handleLogout = () => {
    logout();
    window.dispatchEvent(new Event('auth-change'));
    navigate('/login', { replace: true });
  };

  if (loading) {
    return (
      <main className="min-h-screen bg-[#0A0C10] text-white grid place-items-center p-6">
        <div className="flex flex-col items-center gap-4">
          <div className="h-9 w-9 rounded-full border-2 border-white/15 border-t-[#FF9900] animate-spin" />
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#FF9900]">
            Loading Member Portal…
          </p>
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <main className="min-h-screen bg-[#0A0C10] text-white grid place-items-center p-6">
        <div className="max-w-md w-full border border-red-500/30 bg-red-500/10 p-6 rounded-xl text-center space-y-4">
          <p className="font-mono text-sm text-red-300">{error}</p>
          <button
            type="button"
            onClick={loadPortal}
            className="bg-[#FF9900] text-[#111] font-mono text-xs font-bold px-5 py-2.5 rounded-md uppercase tracking-widest cursor-pointer"
          >
            Retry
          </button>
        </div>
      </main>
    );
  }

  const user = portalData?.user;
  const summary = portalData?.summary || { totalPresent: 0, totalAbsent: 0, nightSlipsMissed: 0, totalSessions: 0 };
  const absentDates = portalData?.absentDates || [];
  const nightSlipsMissed = portalData?.nightSlipsMissed || [];
  const isAdmin = user?.role === 'admin';

  return (
    <div
      className="min-h-screen bg-[#0A0C10] text-white overflow-x-clip"
      style={{
        backgroundImage:
          'linear-gradient(to right,rgba(255,255,255,0.03) 1px,transparent 1px),linear-gradient(to bottom,rgba(255,255,255,0.03) 1px,transparent 1px)',
        backgroundSize: '80px 80px',
      }}
    >
      {/* Header */}
      <header className="border-b border-white/10 bg-[#0d1017]/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-3">
            <img
              src={awsIcon}
              alt="AWS SBG"
              className="w-9 h-9 rounded-lg object-cover border border-white/15"
            />
            <div>
              <p className="text-sm font-semibold text-white leading-tight">AWS SBG Portal</p>
              <p className="font-mono text-[10px] text-[#dbc2ad] uppercase tracking-widest">
                Member Dashboard
              </p>
            </div>
          </Link>

          <div className="flex items-center gap-3">
            {isAdmin && (
              <Link
                to="/admin"
                className="font-mono text-xs bg-[#FF9900]/15 text-[#FF9900] border border-[#FF9900]/40 hover:bg-[#FF9900]/25 px-3 py-1.5 rounded-md uppercase tracking-wider transition-colors"
              >
                Admin Panel
              </Link>
            )}
            <Link
              to="/account"
              className="font-mono text-xs text-[#dbc2ad] hover:text-white border border-white/10 px-3 py-1.5 rounded-md transition-colors"
            >
              Account
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="font-mono text-xs text-[#f87171] hover:text-white hover:bg-red-500/15 border border-red-500/25 px-3 py-1.5 rounded-md transition-colors cursor-pointer"
            >
              Logout
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-8">
        {/* Member Identity Card */}
        <section className="border border-white/10 bg-[#111318]/90 rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 bg-white/5 border border-white/10 px-3 py-1 rounded-full font-mono text-[11px] uppercase tracking-widest text-[#FF9900]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF9900]" />
              {user?.role === 'admin' ? 'Admin Member' : 'Club Member'}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
              {user?.name || 'Member'}
            </h1>
            <p className="font-mono text-xs sm:text-sm text-[#dbc2ad]">{user?.email}</p>
          </div>

          <div className="border border-white/10 bg-white/5 rounded-lg px-5 py-4 min-w-[220px] space-y-2">
            <div>
              <p className="font-mono text-[10px] text-[#dbc2ad] uppercase tracking-widest mb-0.5">
                Registered Domain
              </p>
              <p className="text-lg font-semibold text-white">
                {user?.domain ? user.domain : 'Not assigned yet'}
              </p>
            </div>
            {user?.reg_no && (
              <div className="pt-2 border-t border-white/10">
                <p className="font-mono text-[10px] text-[#dbc2ad] uppercase tracking-widest mb-0.5">
                  Reg No
                </p>
                <p className="font-mono text-sm text-[#FF9900]">{user.reg_no}</p>
              </div>
            )}
          </div>
        </section>

        {/* Attendance Summary */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="border border-emerald-500/25 bg-emerald-500/5 rounded-xl p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="font-mono text-xs uppercase tracking-widest text-emerald-300">
                Total Present
              </span>
              <span className="material-symbols-outlined text-emerald-400">check_circle</span>
            </div>
            <p className="font-mono text-4xl font-bold text-emerald-400">{summary.totalPresent}</p>
            <p className="font-mono text-[11px] text-white/50 mt-1">
              Out of {summary.totalSessions} recorded session{summary.totalSessions === 1 ? '' : 's'}
            </p>
          </div>

          <div className="border border-red-500/25 bg-red-500/5 rounded-xl p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="font-mono text-xs uppercase tracking-widest text-red-300">
                Total Absent
              </span>
              <span className="material-symbols-outlined text-red-400">cancel</span>
            </div>
            <p className="font-mono text-4xl font-bold text-red-400">{summary.totalAbsent}</p>
            <p className="font-mono text-[11px] text-white/50 mt-1">
              {summary.totalAbsent === 0 ? 'Perfect attendance so far' : 'Dates listed below'}
            </p>
          </div>

          <div className="border border-amber-500/25 bg-amber-500/5 rounded-xl p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="font-mono text-xs uppercase tracking-widest text-amber-300">
                Night Slips Missed
              </span>
              <span className="material-symbols-outlined text-amber-400">nights_stay</span>
            </div>
            <p className="font-mono text-4xl font-bold text-amber-400">{summary.nightSlipsMissed}</p>
            <p className="font-mono text-[11px] text-white/50 mt-1">
              {summary.nightSlipsMissed === 0 ? 'No missed night slips' : 'With purpose details below'}
            </p>
          </div>
        </section>

        {/* Detailed Records */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Absent Dates */}
          <div className="border border-white/10 bg-[#111318]/90 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-white/10 bg-white/5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-red-400 text-xl">event_busy</span>
                <h2 className="font-mono text-sm uppercase tracking-widest font-semibold text-white">
                  Dates Absent
                </h2>
              </div>
              <span className="font-mono text-xs text-red-300 bg-red-500/15 px-2.5 py-0.5 rounded">
                {absentDates.length}
              </span>
            </div>

            {absentDates.length === 0 ? (
              <div className="p-8 text-center text-sm text-white/50 font-mono">
                No absences recorded. Keep it up!
              </div>
            ) : (
              <ul className="divide-y divide-white/5 max-h-[380px] overflow-y-auto">
                {absentDates.map((item) => (
                  <li
                    key={`${item.sessionId}-${item.date}`}
                    className="px-6 py-3.5 flex items-center justify-between hover:bg-white/[0.02]"
                  >
                    <div>
                      <p className="text-sm font-medium text-white">{formatDisplayDate(item.date)}</p>
                      <p className="font-mono text-[11px] text-white/45">{item.date}</p>
                    </div>
                    <span className="font-mono text-[11px] uppercase tracking-wider px-2.5 py-1 rounded bg-red-500/15 text-red-300 border border-red-500/30">
                      Absent
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Night Slips Missed */}
          <div className="border border-white/10 bg-[#111318]/90 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-white/10 bg-white/5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-amber-400 text-xl">bedtime_off</span>
                <h2 className="font-mono text-sm uppercase tracking-widest font-semibold text-white">
                  Night Slips Missed
                </h2>
              </div>
              <span className="font-mono text-xs text-amber-300 bg-amber-500/15 px-2.5 py-0.5 rounded">
                {nightSlipsMissed.length}
              </span>
            </div>

            {nightSlipsMissed.length === 0 ? (
              <div className="p-8 text-center text-sm text-white/50 font-mono">
                No missed night slips recorded.
              </div>
            ) : (
              <ul className="divide-y divide-white/5 max-h-[380px] overflow-y-auto">
                {nightSlipsMissed.map((item) => (
                  <li
                    key={`${item.sessionId}-${item.date}`}
                    className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-white/[0.02]"
                  >
                    <div>
                      <p className="text-sm font-medium text-white">{formatDisplayDate(item.date)}</p>
                      <p className="font-mono text-[11px] text-white/45">{item.date}</p>
                    </div>
                    <div className="sm:text-right">
                      <p className="font-mono text-[10px] uppercase tracking-widest text-amber-300/80">
                        Purpose
                      </p>
                      <p className="text-sm text-amber-200 font-medium">{item.purpose}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
