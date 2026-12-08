import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { addDays, formatClock, formatDayLabel, isoWeekday, mondayOf } from '../lib/dates';
import { getPushState, type PushState } from '../lib/push';
import { cleaningPosition, cleaningWeekNumber, ricePosition } from '../lib/rotation';
import { KIND_META, taskStatus, type Member, type Task } from '../lib/types';
import { useHousehold, useTasks } from '../hooks/household';
import { TaskCard } from '../components/TaskCard';
import { Avatar, Empty, Section, Spinner } from '../components/ui';

export function Dashboard() {
  const { household, me, members, settings, today } = useHousehold();
  const { tasks, error } = useTasks(addDays(today, -28), addDays(today, 14));
  const [push, setPush] = useState<PushState | null>(null);
  useEffect(() => { getPushState().then(setPush).catch(() => setPush('unsupported')); }, []);

  if (!household || !settings) return null;
  const byPos = (p: number | null) => (p == null ? undefined : members.find((m) => m.rotation_position === p));
  const monday = mondayOf(today);
  const weekNo = cleaningWeekNumber(settings, today);

  const riceToday = tasks?.find((t) => t.kind === 'rice' && t.due_date === today);
  let nextRiceDay = today;
  while (ricePosition(settings, members.length, nextRiceDay) == null && nextRiceDay < addDays(today, 400)) {
    nextRiceDay = addDays(nextRiceDay, 1);
  }
  const weekTasks = tasks?.filter((t) => t.kind !== 'rice' && t.period_start >= monday && t.period_end <= addDays(monday, 6)) ?? [];
  const kitchen = weekTasks.find((t) => t.kind === 'kitchen');
  const cleaner = kitchen?.assignment
    ? members.find((m) => m.id === kitchen.assignment!.member_id)
    : byPos(cleaningPosition(settings, members.length, weekNo ? today : settings.cleaning_start_date));
  const missed = tasks?.filter((t) => taskStatus(t, today) === 'missed') ?? [];
  const mineNext = tasks?.filter((t) => t.assignment?.member_id === me?.id && ['due', 'upcoming'].includes(taskStatus(t, today))).slice(0, 4) ?? [];

  return (
    <div className="screen">
      <header className="screen-head">
        <p className="eyebrow">{formatDayLabel(today, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
        <h1>{household.name}</h1>
      </header>

      {push && push !== 'on' && (
        <Link to="/notifications" className="banner">
          <span>🔔</span>
          <span className="grow">
            {push === 'needs-install' ? 'Add Chores to your Home Screen to get reminders.'
              : push === 'denied' ? 'Notifications are blocked. Tap to see how to turn them on.'
              : 'Turn on reminders for this iPhone.'}
          </span>
          <span aria-hidden>›</span>
        </Link>
      )}

      {error && <p className="notice notice-error">{error}</p>}
      {!tasks ? <Spinner /> : (
        <>
          <div className="hero-grid">
            <div className="hero-card">
              <div className="hero-label">{KIND_META.rice.icon} Rice tonight</div>
              {riceToday ? (
                <HeroPerson member={members.find((m) => m.id === riceToday.assignment?.member_id)} meId={me?.id}
                  sub={riceToday.completion ? 'Done ✓' : `Reminder at ${formatClock(riceToday.remind_at, household.timezone)}`} />
              ) : (
                <HeroPerson member={byPos(ricePosition(settings, members.length, nextRiceDay))} meId={me?.id}
                  sub={isoWeekday(today) > 5 ? `No rice on weekends · next ${formatDayLabel(nextRiceDay)}` : `Starts ${formatDayLabel(nextRiceDay)}`} />
              )}
            </div>
            <div className="hero-card">
              <div className="hero-label">🧽 {weekNo ? `Week ${weekNo} cleaner` : 'First cleaner'}</div>
              <HeroPerson member={cleaner} meId={me?.id}
                sub={weekNo ? 'Kitchen · Hall · Trash Tue & Fri' : `Starts ${formatDayLabel(settings.cleaning_start_date)}`} />
            </div>
          </div>

          {weekTasks.length > 0 && (
            <Section title="This week's cleaning">
              <div className="stack">{weekTasks.map((t) => <TaskCard key={t.id} task={t} />)}</div>
            </Section>
          )}

          {missed.length > 0 && (
            <Section title={`Missed (${missed.length})`}>
              <div className="stack">{missed.map((t) => <TaskCard key={t.id} task={t} />)}</div>
            </Section>
          )}

          <Section title="Up next for you" action={<Link to="/mine" className="link">All</Link>}>
            {mineNext.length ? <div className="stack">{mineNext.map((t: Task) => <TaskCard key={t.id} task={t} />)}</div>
              : <Empty icon="🌿">Nothing on your plate right now.</Empty>}
          </Section>
        </>
      )}
    </div>
  );
}

function HeroPerson({ member, meId, sub }: { member: Member | undefined; meId?: string; sub: string }) {
  return (
    <div className="hero-person">
      <Avatar member={member} size={44} />
      <div>
        <div className="hero-name">{member ? (member.id === meId ? 'You' : member.display_name) : '—'}</div>
        <div className="muted small">{sub}</div>
      </div>
    </div>
  );
}
