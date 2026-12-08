import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { disablePush } from '../lib/push';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/auth';
import { useHousehold } from '../hooks/household';
import { Avatar, Section, useAction } from '../components/ui';

export function More() {
  const { session } = useAuth();
  const { me, household, reload } = useHousehold();
  const { busy, run } = useAction();
  const [name, setName] = useState(me?.display_name ?? '');
  if (!me || !household) return null;

  return (
    <div className="screen">
      <header className="screen-head"><p className="eyebrow">{household.name}</p><h1>More</h1></header>
      <div className="card row gap">
        <Avatar member={me} size={48} />
        <div className="grow">
          <input className="inline-input strong" value={name} maxLength={40} onChange={(e) => setName(e.target.value)}
            onBlur={() => { if (name.trim() && name !== me.display_name) void run(async () => { await api.updateMember(me.id, name.trim()); await reload(); }, 'Name saved'); }} />
          <div className="muted small">{session?.user.email} · Slot {me.rotation_position} · {me.role === 'admin' ? 'Admin' : 'Roommate'}</div>
        </div>
      </div>
      <Section title="">
        <div className="card list">
          <Link className="list-row" to="/history"><span>📜</span><span className="grow">Task history</span><span>›</span></Link>
          <Link className="list-row" to="/notifications"><span>🔔</span><span className="grow">Notification settings</span><span>›</span></Link>
          {me.role === 'admin' && <Link className="list-row" to="/admin"><span>⚙️</span><span className="grow">Admin settings</span><span>›</span></Link>}
        </div>
      </Section>
      <button className="btn btn-ghost btn-block danger" disabled={busy}
        onClick={() => run(async () => { await disablePush().catch(() => undefined); await supabase.auth.signOut(); })}>
        Sign out
      </button>
      <p className="muted small center">Signing out turns off reminders on this device.</p>
    </div>
  );
}
