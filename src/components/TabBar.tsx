import { NavLink } from 'react-router-dom';

const TABS = [
  { to: '/', label: 'Home', icon: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z' },
  { to: '/mine', label: 'My Tasks', icon: 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9' },
  { to: '/week', label: 'Week', icon: 'M4 6h16M4 12h16M4 18h10' },
  { to: '/calendar', label: 'Rotation', icon: 'M7 3v3m10-3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z' },
  { to: '/more', label: 'More', icon: 'M5 12h.01M12 12h.01M19 12h.01' },
];

export function TabBar() {
  return (
    <nav className="tabbar">
      {TABS.map((t) => (
        <NavLink key={t.to} to={t.to} end={t.to === '/'} className={({ isActive }) => `tab ${isActive ? 'tab-active' : ''}`}>
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth={t.label === 'More' ? 3.2 : 1.8}
            strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={t.icon} /></svg>
          <span>{t.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
