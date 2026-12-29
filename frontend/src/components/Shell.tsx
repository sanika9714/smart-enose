import { keys, POLL_MS } from '@enose/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  Bell,
  BrainCircuit,
  Cpu,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  Sun,
  SunMoon,
  Users,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { type ThemeMode, useTheme } from '../lib/theme';
import { Logo } from './Logo';

interface Item {
  to: string;
  label: string;
  icon: ReactNode;
  admin?: boolean;
  badge?: number;
}

function NavItem({ item }: { item: Item }) {
  return (
    <NavLink to={item.to} end={item.to === '/app'} className="nav-link">
      {item.icon}
      {item.label}
      {!!item.badge && <span className="nav-count">{item.badge > 99 ? '99+' : item.badge}</span>}
    </NavLink>
  );
}

const THEME_NEXT: Record<ThemeMode, ThemeMode> = { system: 'light', light: 'dark', dark: 'system' };

export function Shell() {
  const { user, isAdmin, signOut } = useAuth();
  const { mode, setMode } = useTheme();
  const [drawer, setDrawer] = useState(false);
  const loc = useLocation();
  useEffect(() => setDrawer(false), [loc.pathname]);

  const open = useQuery({
    queryKey: keys.alerts('open'),
    queryFn: () => api.alerts({ state: 'open' }),
    refetchInterval: POLL_MS.alerts,
  });
  const openCount = open.data?.length ?? 0;

  const monitor: Item[] = [
    { to: '/app', label: 'Overview', icon: <LayoutDashboard size={18} /> },
    { to: '/app/live', label: 'Live monitor', icon: <Activity size={18} /> },
    { to: '/app/analytics', label: 'Analytics', icon: <BarChart3 size={18} /> },
    { to: '/app/alerts', label: 'Alerts', icon: <Bell size={18} />, badge: openCount },
  ];
  const manage: Item[] = [
    { to: '/app/collect', label: 'Data collection', icon: <FlaskConical size={18} /> },
    { to: '/app/devices', label: 'Devices', icon: <Cpu size={18} /> },
    { to: '/app/model', label: 'Model', icon: <BrainCircuit size={18} /> },
    { to: '/app/users', label: 'Users', icon: <Users size={18} />, admin: true },
    { to: '/app/settings', label: 'Settings', icon: <Settings size={18} /> },
  ];
  const ThemeIcon = mode === 'light' ? Sun : mode === 'dark' ? Moon : SunMoon;
  const initials = (user?.name ?? '?')
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <div className={`shell ${drawer ? 'drawer-open' : ''}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <Logo to="/app" />
        <nav className="stack" style={{ gap: 2 }}>
          <div className="nav-section">Monitor</div>
          {monitor.map((i) => (
            <NavItem key={i.to} item={i} />
          ))}
          <div className="nav-section">Manage</div>
          {manage
            .filter((i) => !i.admin || isAdmin)
            .map((i) => (
              <NavItem key={i.to} item={i} />
            ))}
        </nav>
        <div className="sidebar-foot">
          <button
            type="button"
            className="nav-link"
            style={{ border: 0, background: 'transparent', cursor: 'pointer', width: '100%' }}
            onClick={() => setMode(THEME_NEXT[mode])}
          >
            <ThemeIcon size={18} />
            Theme: {mode === 'system' ? 'System' : mode === 'light' ? 'Light' : 'Dark'}
          </button>
          <div className="user-chip">
            <div className="avatar" aria-hidden>
              {initials}
            </div>
            <div className="who" style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: 13 }}>{user?.name}</div>
              <div className="faint" style={{ fontSize: 12 }}>
                {user?.role === 'admin' ? 'Admin' : 'Viewer'}
              </div>
            </div>
            <button type="button" className="btn btn-ghost btn-icon" onClick={signOut} title="Sign out">
              <LogOut size={16} />
              <span className="sr-only">Sign out</span>
            </button>
          </div>
        </div>
      </aside>
      {drawer && <div className="scrim" onClick={() => setDrawer(false)} aria-hidden />}

      <div className="main">
        <div className="topbar">
          <button type="button" className="btn btn-ghost btn-icon" onClick={() => setDrawer(true)}>
            <Menu size={20} />
            <span className="sr-only">Open menu</span>
          </button>
          <Logo to="/app" compact />
        </div>
        <main className="content">
          <Outlet />
        </main>
        <nav className="tabbar" aria-label="Quick navigation">
          {monitor.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.to === '/app'}>
              {i.icon}
              {i.label.split(' ')[0]}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
