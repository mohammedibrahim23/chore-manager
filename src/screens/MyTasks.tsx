import { useState } from 'react';
import { addDays } from '../lib/dates';
import { taskStatus, type Task, type TaskStatus } from '../lib/types';
import { useHousehold, useTasks } from '../hooks/household';
import { TaskCard } from '../components/TaskCard';
import { Empty, Section, Spinner } from '../components/ui';

export function MyTasks() {
  const { me, today, settings } = useHousehold();
  const horizon = settings?.generation_horizon_days ?? 21;
  const { tasks, error } = useTasks(addDays(today, -60), addDays(today, horizon));
  const [showDone, setShowDone] = useState(false);
  if (!me) return null;

  const mine = (tasks ?? []).filter((t) => t.assignment?.member_id === me.id);
  const group = (s: TaskStatus) => mine.filter((t) => taskStatus(t, today) === s);
  const due = group('due');
  const groups: [string, Task[]][] = [
    ['Missed', group('missed')],
    ['Today', due.filter((t) => t.due_date === today)],
    ['This week', due.filter((t) => t.due_date !== today)],
    ['Coming up', group('upcoming')],
  ];
  const done = group('done').reverse();

  return (
    <div className="screen">
      <header className="screen-head"><p className="eyebrow">{me.display_name}</p><h1>My Tasks</h1></header>
      {error && <p className="notice notice-error">{error}</p>}
      {!tasks ? <Spinner /> : (
        <>
          {groups.every(([, list]) => list.length === 0) && <Empty icon="✨">No open tasks. Enjoy the day.</Empty>}
          {groups.map(([title, list]) => list.length > 0 && (
            <Section key={title} title={title}>
              <div className="stack">{list.map((t) => <TaskCard key={t.id} task={t} />)}</div>
            </Section>
          ))}
          <Section title={`Done (${done.length})`} action={
            <button className="link" onClick={() => setShowDone((v) => !v)}>{showDone ? 'Hide' : 'Show'}</button>}>
            {showDone && <div className="stack">{done.map((t) => <TaskCard key={t.id} task={t} />)}</div>}
          </Section>
        </>
      )}
    </div>
  );
}
