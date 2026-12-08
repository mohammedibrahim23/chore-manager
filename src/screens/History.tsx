import { useState } from 'react';
import { addDays, formatDayLabel } from '../lib/dates';
import { taskStatus, type Task } from '../lib/types';
import { useHousehold, useTasks } from '../hooks/household';
import { TaskCard } from '../components/TaskCard';
import { Avatar, Empty, Section, Spinner } from '../components/ui';

type Filter = 'all' | 'done' | 'missed' | 'mine';

export function History() {
  const { today, members, me } = useHousehold();
  const [days, setDays] = useState(30);
  const [filter, setFilter] = useState<Filter>('all');
  const { tasks, error } = useTasks(addDays(today, -days), today);

  const closed = (tasks ?? []).filter((t) => ['done', 'missed'].includes(taskStatus(t, today)));
  const shown = closed.filter((t) => filter === 'all' || (filter === 'mine' ? t.assignment?.member_id === me?.id : taskStatus(t, today) === filter));
  const byDay = new Map<string, Task[]>();
  for (const t of [...shown].reverse()) byDay.set(t.due_date, [...(byDay.get(t.due_date) ?? []), t]);

  return (
    <div className="screen">
      <header className="screen-head"><p className="eyebrow">Last {days} days</p><h1>History</h1></header>
      {error && <p className="notice notice-error">{error}</p>}
      {!tasks ? <Spinner /> : (
        <>
          <Section title="Scoreboard">
            <div className="card">
              {members.map((m) => {
                const theirs = closed.filter((t) => t.assignment?.member_id === m.id);
                const done = theirs.filter((t) => t.completion).length;
                const pct = theirs.length ? Math.round((done / theirs.length) * 100) : null;
                return (
                  <div key={m.id} className="row gap score-row">
                    <Avatar member={m} size={28} />
                    <span className="grow">{m.display_name}</span>
                    <span className="muted small">{done}/{theirs.length}</span>
                    <span className="bar"><span style={{ width: `${pct ?? 0}%` }} /></span>
                  </div>
                );
              })}
            </div>
          </Section>

          <div className="chips">
            {(['all', 'done', 'missed', 'mine'] as Filter[]).map((f) => (
              <button key={f} className={`chip ${filter === f ? 'chip-on' : ''}`} onClick={() => setFilter(f)}>
                {f === 'all' ? 'All' : f === 'done' ? 'Done' : f === 'missed' ? 'Missed' : 'Mine'}
              </button>
            ))}
          </div>

          {byDay.size === 0 && <Empty icon="📭">Nothing here yet.</Empty>}
          {[...byDay.entries()].map(([day, list]) => (
            <Section key={day} title={formatDayLabel(day, { weekday: 'long', month: 'short', day: 'numeric' })}>
              <div className="stack">{list.map((t) => <TaskCard key={t.id} task={t} showDate={false} />)}</div>
            </Section>
          ))}
          {days < 180 && <button className="btn btn-ghost btn-block" onClick={() => setDays(days * 3)}>Show older</button>}
        </>
      )}
    </div>
  );
}
