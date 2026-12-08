import { useMemo, useState } from 'react';
import { addDays, formatDayLabel, isoWeekday, mondayOf, parseDay, formatDay } from '../lib/dates';
import { cleaningPosition, cleaningWeekNumber, ricePosition } from '../lib/rotation';
import { colorFor, type Member } from '../lib/types';
import { useHousehold, useTasks } from '../hooks/household';
import { Avatar, initials } from '../components/ui';

function monthStart(day: string) { return `${day.slice(0, 8)}01`; }
function shiftMonth(first: string, n: number) {
  const d = new Date(parseDay(first));
  d.setUTCMonth(d.getUTCMonth() + n);
  return formatDay(d.getTime());
}

export function Rotation() {
  const { today, settings, members, me } = useHousehold();
  const [month, setMonth] = useState(() => monthStart(today < '2026-12-07' ? '2026-12-07' : today));
  const gridStart = mondayOf(month);
  const nextMonth = shiftMonth(month, 1);
  const gridEnd = addDays(mondayOf(addDays(nextMonth, -1)), 6);
  const { tasks } = useTasks(gridStart, gridEnd);

  const weeks = useMemo(() => {
    const out: string[][] = [];
    for (let w = gridStart; w <= gridEnd; w = addDays(w, 7)) out.push(Array.from({ length: 7 }, (_, i) => addDays(w, i)));
    return out;
  }, [gridStart, gridEnd]);

  if (!settings) return null;
  const n = members.length;
  const byPos = (p: number | null) => (p == null ? undefined : members.find((m) => m.rotation_position === p));
  // Saved tasks win (they include hand-offs); otherwise show the rotation's plan.
  const riceFor = (day: string): { m?: Member; manual: boolean } => {
    const t = tasks?.find((x) => x.kind === 'rice' && x.due_date === day);
    if (t?.assignment) return { m: members.find((x) => x.id === t.assignment!.member_id), manual: t.assignment.source === 'manual' };
    return { m: byPos(ricePosition(settings, n, day)), manual: false };
  };

  return (
    <div className="screen">
      <header className="screen-head"><p className="eyebrow">Five-person rotation</p><h1>Rotation Calendar</h1></header>
      <div className="week-nav">
        <button className="btn btn-ghost btn-sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
        <button className="week-range" onClick={() => setMonth(monthStart(today))}>
          {formatDayLabel(month, { month: 'long', year: 'numeric' })}
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => setMonth(nextMonth)} aria-label="Next month">›</button>
      </div>

      <div className="cal card">
        <div className="cal-row cal-head">
          <span title="Cleaning week">🧽</span>
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i}>{d}</span>)}
        </div>
        {weeks.map((week) => {
          const cleaner = byPos(cleaningPosition(settings, n, week[0]));
          const wk = cleaningWeekNumber(settings, week[0]);
          return (
            <div key={week[0]} className="cal-row">
              <span className="cal-week" title={wk ? `Week ${wk}` : ''}>
                {cleaner ? <span className="cal-chip" style={{ background: colorFor(cleaner.rotation_position) }}>{initials(cleaner.display_name)}</span> : ''}
              </span>
              {week.map((day) => {
                const { m, manual } = isoWeekday(day) <= 5 ? riceFor(day) : { m: undefined, manual: false };
                const trash = cleaner && (isoWeekday(day) === 2 || isoWeekday(day) === 5) && wk;
                return (
                  <span key={day} className={`cal-cell ${day.slice(0, 7) !== month.slice(0, 7) ? 'cal-out' : ''} ${day === today ? 'cal-today' : ''}`}>
                    <span className="cal-num">{Number(day.slice(8))}</span>
                    {m ? (
                      <span className={`cal-dot ${manual ? 'cal-manual' : ''}`} style={{ background: colorFor(m.rotation_position) }}
                        title={`Rice: ${m.display_name}`}>{initials(m.display_name)}</span>
                    ) : <span className="cal-dot cal-none" />}
                    {trash ? <span className="cal-trash" title="Trash night">🗑</span> : null}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="card legend">
        {members.map((m) => (
          <div key={m.id} className="row gap">
            <Avatar member={m} size={28} />
            <span className="grow">{m.display_name}{m.id === me?.id ? ' (you)' : ''}</span>
            <span className="muted small">Slot {m.rotation_position}</span>
          </div>
        ))}
        <p className="muted small">
          Circles show who cooks rice each weekday. The left column shows that week's cleaner, who also takes out the trash (🗑) on
          Tuesday and Friday. A dashed circle means the day was handed off. Rice starts {formatDayLabel(settings.rice_start_date)}
          {' '}with Person {settings.rice_start_position}; cleaning week 1 starts {formatDayLabel(settings.cleaning_start_date)}
          {' '}with Person {settings.cleaning_start_position}.
        </p>
      </div>
    </div>
  );
}
