import { useState } from 'react';
import { addDays, formatDayLabel, mondayOf, rangeDays } from '../lib/dates';
import { cleaningPosition, cleaningWeekNumber, ricePosition } from '../lib/rotation';
import { useHousehold, useTasks } from '../hooks/household';
import { TaskCard } from '../components/TaskCard';
import { Avatar, Spinner } from '../components/ui';

export function Week() {
  const { today, settings, members, me } = useHousehold();
  const [monday, setMonday] = useState(() => mondayOf(today));
  const sunday = addDays(monday, 6);
  const { tasks, error } = useTasks(monday, sunday);
  if (!settings) return null;

  const weekNo = cleaningWeekNumber(settings, monday);
  const cleaner = members.find((m) => m.rotation_position === cleaningPosition(settings, members.length, monday));

  return (
    <div className="screen">
      <header className="screen-head">
        <p className="eyebrow">{weekNo ? `Week ${weekNo}` : 'Before the rotation starts'}</p>
        <h1>Weekly Schedule</h1>
      </header>
      <div className="week-nav">
        <button className="btn btn-ghost btn-sm" onClick={() => setMonday(addDays(monday, -7))} aria-label="Previous week">‹</button>
        <button className="week-range" onClick={() => setMonday(mondayOf(today))}>
          {formatDayLabel(monday, { month: 'short', day: 'numeric' })} – {formatDayLabel(sunday, { month: 'short', day: 'numeric' })}
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => setMonday(addDays(monday, 7))} aria-label="Next week">›</button>
      </div>

      {cleaner && weekNo && (
        <div className="card row gap">
          <Avatar member={cleaner} size={40} />
          <div className="grow">
            <div className="strong">{cleaner.id === me?.id ? 'You are' : `${cleaner.display_name} is`} on cleaning duty</div>
            <div className="muted small">Kitchen and hall by Sunday · trash Tuesday and Friday</div>
          </div>
        </div>
      )}

      {error && <p className="notice notice-error">{error}</p>}
      {!tasks ? <Spinner /> : rangeDays(monday, sunday).map((day) => {
        const dayTasks = tasks.filter((t) => t.due_date === day);
        const projectedRice = ricePosition(settings, members.length, day);
        const projected = !dayTasks.some((t) => t.kind === 'rice') && projectedRice
          ? members.find((m) => m.rotation_position === projectedRice) : undefined;
        return (
          <div key={day} className={`day ${day === today ? 'day-today' : ''}`}>
            <div className="day-head">
              <span>{formatDayLabel(day, { weekday: 'long' })}</span>
              <span className="muted">{formatDayLabel(day, { month: 'short', day: 'numeric' })}</span>
            </div>
            <div className="stack">
              {dayTasks.map((t) => <TaskCard key={t.id} task={t} showDate={false} />)}
              {projected && (
                <div className="task task-projected">
                  <div className="task-icon">🍚</div>
                  <div className="task-body"><div className="task-title">Cook rice</div><div className="task-sub">Scheduled by rotation</div></div>
                  <div className="task-right"><div className="task-assignee"><Avatar member={projected} size={26} />
                    <span className="task-assignee-name">{projected.display_name}</span></div></div>
                </div>
              )}
              {dayTasks.length === 0 && !projected && <div className="muted small day-empty">No chores</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
