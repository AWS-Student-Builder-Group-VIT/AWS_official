import { NavLink, Link, useNavigate } from 'react-router-dom';
import { getUser, logout } from '../utils/auth';
import awsIcon from '../assets/aws_icon.jpeg';

const ADMIN_LINKS = [
  { to: '/admin', label: 'Attendance', icon: 'fact_check', end: true },
  { to: '/admin/members', label: 'Manage Members', icon: 'group', end: false },
  { to: '/admin/quizzes', label: 'Quizzes & SDG', icon: 'quiz', end: false },
];

export default function AdminNav() {
  const navigate = useNavigate();
  const user = getUser();

  const handleLogout = () => {
    logout();
    window.dispatchEvent(new Event('auth-change'));
    navigate('/login', { replace: true });
  };

  return (
    <header className="border-b border-white/10 bg-[#0d1017]/95 backdrop-blur sticky top-0 z-30">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link to="/" className="flex items-center gap-3 group">
            <img
              src={awsIcon}
              alt="AWS SBG"
              className="w-9 h-9 rounded-lg object-cover border border-white/15"
            />
            <div>
              <p className="text-sm font-semibold text-white leading-tight group-hover:text-[#FF9900] transition-colors">
                AWS SBG Admin
              </p>
              <p className="font-mono text-[10px] text-[#dbc2ad] uppercase tracking-widest">
                {user?.name || user?.email || 'Administrator'}
              </p>
            </div>
          </Link>
        </div>

        <nav className="w-full md:w-auto flex flex-wrap items-center gap-1.5 bg-white/5 border border-white/10 p-1 rounded-lg">
          {ADMIN_LINKS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex-1 sm:flex-none justify-center flex items-center gap-1.5 px-2.5 sm:px-3 py-2 sm:py-1.5 rounded-md font-mono text-[11px] sm:text-xs uppercase tracking-wider transition-all whitespace-nowrap ${
                  isActive
                    ? 'bg-[#FF9900] text-[#111] font-bold shadow'
                    : 'text-[#dbc2ad] hover:text-white hover:bg-white/5'
                }`
              }
            >
              <span className="material-symbols-outlined text-[16px]">{item.icon}</span>
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          <Link
            to="/portal"
            className="font-mono text-xs text-[#dbc2ad] hover:text-white border border-white/10 px-3 py-1.5 rounded-md transition-colors flex items-center gap-1.5"
          >
            <span className="material-symbols-outlined text-[15px]">person</span>
            My Portal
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
  );
}
