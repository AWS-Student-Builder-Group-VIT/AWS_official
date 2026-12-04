import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { fetchMe, getToken, logout } from '../utils/auth';

export default function ProtectedRoute({ children, requireAdmin = false }) {
  const location = useLocation();
  const hasToken = Boolean(getToken());
  const [authState, setAuthState] = useState({
    verifiedPath: '',
    status: 'checking', // 'checking' | 'authorized' | 'unauthenticated' | 'forbidden'
    accessError: '',
  });

  useEffect(() => {
    let active = true;
    if (!hasToken) {
      return () => { active = false; };
    }

    fetchMe().then((res) => {
      if (!active) return;
      if (!res.ok || !res.user) {
        if (res.status === 401 || res.status === 403) {
          logout();
          window.dispatchEvent(new Event('auth-change'));
        }
        setAuthState({
          verifiedPath: location.pathname,
          status: 'unauthenticated',
          accessError: res.error || '',
        });
        return;
      }

      if (requireAdmin && res.user.role !== 'admin') {
        setAuthState({
          verifiedPath: location.pathname,
          status: 'forbidden',
          accessError: '',
        });
        return;
      }

      setAuthState({
        verifiedPath: location.pathname,
        status: 'authorized',
        accessError: '',
      });
    });

    return () => {
      active = false;
    };
  }, [hasToken, location.pathname, requireAdmin]);

  if (!hasToken) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname }}
      />
    );
  }

  const effectiveStatus = authState.verifiedPath === location.pathname ? authState.status : 'checking';

  if (effectiveStatus === 'checking') {
    return (
      <main className="min-h-screen bg-[#080b11] text-[#FF9900] grid place-items-center p-6">
        <div className="flex flex-col items-center gap-4">
          <div className="h-9 w-9 rounded-full border-2 border-white/15 border-t-[#FF9900] animate-spin" />
          <p className="font-mono text-xs uppercase tracking-[0.2em]">Verifying access…</p>
        </div>
      </main>
    );
  }

  if (effectiveStatus === 'unauthenticated') {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname, authError: authState.accessError || undefined }}
      />
    );
  }

  if (effectiveStatus === 'forbidden') {
    return <Navigate to="/portal" replace />;
  }

  return children;
}
