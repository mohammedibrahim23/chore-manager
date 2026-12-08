import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { api } from '../lib/api';
import { addDays, formatDayLabel, isoWeekday } from '../lib/dates';
import { cleaningPosition, ricePosition } from '../lib/rotation';
import { supabase } from '../lib/supabase';
import { KIND_META, type Member } from '../lib/types';
import { useHousehold } from '../hooks/household';
import { Avatar, Section, useAction, useToast } from '../components/ui';

export function Admin() {
  const { me, household, members, settings, schedules, reload, version } = useHousehold();
  const { busy, run } = useAction();
  const toast = useToast();
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [form, setForm] = useState(settings);
  useEffect(() => setForm(settings), [settings]);
  useEffect(() => {
    if (!household) return;
    supabase.from('household_invites').select('member_id, code').eq('household_id', household.id)
      .then(({ data }) => setCodes(Object.fromEntries((data ?? []).map((r) => [r.member_id, r.code]))));
  }, [household, version]);

  if (!me || !household || !settings || !form) return null;
  if (me.role !== 'admin') return <Navigate to="/more" replace />;

  const share = async (m: Member, code: string) => {
    const url = `${location.origin}/join/${code}`;
    const text = `Join "${household.name}" on Chores as ${m.display_name}. Invite code: ${code}`;
    if (navigator.share) await navigator.share({ title: 'Chores invite', text, url }).catch(() => undefined);
    else { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Invite copied'); }
  };

  const n = members.length;
  const riceOk = isoWeekday(form.rice_start_date) <= 5;
  const cleanOk = isoWeekday(form.cleaning_start_date) === 1;
  const preview = Array.from({ length: 5 }, (_, i) => addDays(form.rice_start_date, i))
    .filter((d) => ricePosition(form, n, d) != null);

  return (
    <div className="screen">
      <header className="screen-head"><p className="eyebrow">{household.name}</p><h1>Admin Settings</h1></header>

      <Section title="Roommates & invites">
        <div className="card">
          {members.map((m) => (
            <MemberRow key={m.id} m={m} isMe={m.id === me.id} code={codes[m.id]} busy={busy}
              onRename={(name) => run(async () => { await api.updateMember(m.id, name); await reload(); }, 'Saved')}
              onRole={(role) => run(async () => { await api.updateMember(m.id, null, role); await reload(); }, 'Role updated')}
              onShare={(code) => share(m, code)}
              onNewCode={() => run(async () => { const c = await api.regenerateInvite(m.id); setCodes({ ...codes, [m.id]: c }); }, 'New code created')}
              onRelease={() => {
                if (!confirm(`Remove ${m.display_name}'s account from slot ${m.rotation_position}? Their rotation turns stay; a new invite code is created for whoever takes the slot.`)) return;
                void run(async () => { await api.releaseMember(m.id); await reload(); }, 'Slot reopened');
              }} />
          ))}
        </div>
      </Section>

      <Section title="Rotation">
        <div className="card form">
          <div className="grid2">
            <label>Rice starts<input type="date" value={form.rice_start_date}
              onChange={(e) => setForm({ ...form, rice_start_date: e.target.value })} /></label>
            <label>with
              <select value={form.rice_start_position} onChange={(e) => setForm({ ...form, rice_start_position: Number(e.target.value) })}>
                {members.map((m) => <option key={m.id} value={m.rotation_position}>{m.display_name}</option>)}
              </select></label>
            <label>Cleaning week 1<input type="date" value={form.cleaning_start_date}
              onChange={(e) => setForm({ ...form, cleaning_start_date: e.target.value })} /></label>
            <label>with
              <select value={form.cleaning_start_position} onChange={(e) => setForm({ ...form, cleaning_start_position: Number(e.target.value) })}>
                {members.map((m) => <option key={m.id} value={m.rotation_position}>{m.display_name}</option>)}
              </select></label>
          </div>
          <label>Create tasks this many days ahead
            <input type="number" min={7} max={60} value={form.generation_horizon_days}
              onChange={(e) => setForm({ ...form, generation_horizon_days: Number(e.target.value) })} /></label>
          {!riceOk && <p className="notice notice-error">Rice must start on a weekday.</p>}
          {!cleanOk && <p className="notice notice-error">Cleaning weeks must start on a Monday.</p>}
          {riceOk && cleanOk && (
            <p className="muted small">
              Preview — rice: {preview.map((d) => `${formatDayLabel(d, { weekday: 'short' })} P${ricePosition(form, n, d)}`).join(', ')}.
              {' '}Cleaning week 1: Person {cleaningPosition(form, n, form.cleaning_start_date)}.
              {' '}Saving changes upcoming unfinished tasks only. Past tasks, completions and hand-offs stay as they are.
            </p>
          )}
          <button className="btn btn-primary btn-block" disabled={busy || !riceOk || !cleanOk}
            onClick={() => run(async () => {
              const changed = await api.updateRotationSettings(household.id, form);
              await reload();
              toast(`Rotation saved · ${changed} upcoming task${changed === 1 ? '' : 's'} updated`);
            })}>
            Save rotation
          </button>
        </div>
      </Section>

      <Section title="Chores & reminder times">
        <div className="card">
          {schedules.map((s) => (
            <div key={s.id} className="toggle-row">
              <span className="grow">{KIND_META[s.kind].icon} {s.title}</span>
              <input type="time" className="time-input" defaultValue={s.reminder_time.slice(0, 5)} disabled={busy}
                onBlur={(e) => {
                  if (e.target.value && e.target.value !== s.reminder_time.slice(0, 5)) {
                    void run(async () => { await api.updateSchedule(s.id, e.target.value, s.active); await reload(); }, 'Reminder time saved');
                  }
                }} />
              <input type="checkbox" className="switch" checked={s.active} disabled={busy} aria-label={`${s.title} active`}
                onChange={(e) => {
                  if (!e.target.checked && !confirm(`Pause "${s.title}"? Upcoming unfinished ${s.title.toLowerCase()} tasks will be removed. Past tasks stay.`)) return;
                  void run(async () => { await api.updateSchedule(s.id, s.reminder_time.slice(0, 5), e.target.checked); await reload(); });
                }} />
            </div>
          ))}
          <p className="muted small">Times are Central Time (America/Chicago) and follow daylight saving automatically.</p>
        </div>
      </Section>
    </div>
  );
}

function MemberRow(p: {
  m: Member; isMe: boolean; code?: string; busy: boolean;
  onRename: (n: string) => void; onRole: (r: 'admin' | 'member') => void;
  onShare: (code: string) => void; onNewCode: () => void; onRelease: () => void;
}) {
  const [name, setName] = useState(p.m.display_name);
  useEffect(() => setName(p.m.display_name), [p.m.display_name]);
  return (
    <div className="member-row">
      <div className="row gap">
        <Avatar member={p.m} size={36} />
        <input className="inline-input grow" value={name} maxLength={40} disabled={p.busy}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => { if (name.trim() && name !== p.m.display_name) p.onRename(name.trim()); }} />
        <span className="muted small">Slot {p.m.rotation_position}</span>
      </div>
      <div className="row gap wrap member-actions">
        {p.m.user_id ? (
          <>
            <span className={`tag ${p.m.role === 'admin' ? 'tag-admin' : ''}`}>{p.m.role === 'admin' ? 'Admin' : 'Joined'}</span>
            {!p.isMe && <button className="link" disabled={p.busy} onClick={() => p.onRole(p.m.role === 'admin' ? 'member' : 'admin')}>
              {p.m.role === 'admin' ? 'Remove admin' : 'Make admin'}</button>}
            {!p.isMe && <button className="link danger" disabled={p.busy} onClick={p.onRelease}>Remove account</button>}
          </>
        ) : p.code ? (
          <>
            <code className="code">{p.code}</code>
            <button className="link" onClick={() => p.onShare(p.code!)}>Share invite</button>
            <button className="link" disabled={p.busy} onClick={p.onNewCode}>New code</button>
          </>
        ) : <button className="link" disabled={p.busy} onClick={p.onNewCode}>Create invite code</button>}
      </div>
    </div>
  );
}
