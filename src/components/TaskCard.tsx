import { useState } from 'react';
import { api } from '../lib/api';
import { formatClock, formatDayLabel, todayIn } from '../lib/dates';
import { KIND_META, taskStatus, type Task } from '../lib/types';
import { useHousehold } from '../hooks/household';
import { Avatar, Sheet, StatusPill, useAction } from './ui';

function whenLabel(t: Task, today: string): string {
  if (t.period_start !== t.period_end) {
    return `Week of ${formatDayLabel(t.period_start, { month: 'short', day: 'numeric' })} · due by Sun`;
  }
  if (t.due_date === today) return 'Today';
  return formatDayLabel(t.due_date);
}

export function TaskCard({ task, showDate = true, compact = false }: { task: Task; showDate?: boolean; compact?: boolean }) {
  const { me, members, memberById, today, household } = useHousehold();
  const { busy, run } = useAction();
  const [handOff, setHandOff] = useState(false);
  const status = taskStatus(task, today);
  const assignee = task.assignment ? memberById.get(task.assignment.member_id) : undefined;
  const isMine = !!me && assignee?.id === me.id;
  const isAdmin = me?.role === 'admin';
  const canAct = isMine || isAdmin;
  const completedBy = task.completion ? members.find((m) => m.user_id === task.completion!.completed_by) : undefined;
  const late = !!task.completion
    && todayIn(household?.timezone ?? 'America/Chicago', new Date(task.completion.completed_at)) > task.period_end;
  const meta = KIND_META[task.kind];

  return (
    <div className={`task task-${status} ${isMine ? 'task-mine' : ''} ${compact ? 'task-compact' : ''}`}>
      <div className="task-icon" aria-hidden>{meta.icon}</div>
      <div className="task-body">
        <div className="task-title">
          {task.title}
          {task.assignment?.source === 'manual' && <span className="tag">Handed off</span>}
        </div>
        <div className="task-sub">
          {showDate && <span>{whenLabel(task, today)}</span>}
          {!task.completion && status !== 'missed' && (
            <span>{showDate ? '· ' : ''}🔔 {task.period_start !== task.period_end
              ? `${formatDayLabel(task.due_date, { weekday: 'short' })} ` : ''}{formatClock(task.remind_at, household?.timezone ?? 'America/Chicago')}</span>
          )}
          {task.completion && (
            <span>
              · {late ? 'Done late' : 'Done'}{completedBy && completedBy.id !== assignee?.id ? ` by ${completedBy.display_name}` : ''}
            </span>
          )}
        </div>
      </div>
      <div className="task-right">
        <div className="task-assignee">
          <Avatar member={assignee} size={26} />
          {!compact && <span className="task-assignee-name">{isMine ? 'You' : assignee?.display_name ?? 'Unassigned'}</span>}
        </div>
        <div className="task-actions">
          {status !== 'done' && status !== 'upcoming' && canAct && (
            <button className="btn btn-sm btn-primary" disabled={busy}
              onClick={() => run(() => api.completeTask(task.id), `${meta.label} marked done`)}>
              Done
            </button>
          )}
          {status === 'done' && (isAdmin || task.completion?.completed_by === me?.user_id) && (
            <button className="btn btn-sm btn-ghost" disabled={busy}
              onClick={() => run(() => api.undoCompletion(task.id), 'Marked as not done')}>
              Undo
            </button>
          )}
          {status !== 'done' && canAct && (
            <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setHandOff(true)} aria-label="Hand off">
              ⇄
            </button>
          )}
          {!compact && <StatusPill status={status} />}
        </div>
      </div>

      <Sheet open={handOff} onClose={() => setHandOff(false)} title={`Hand off: ${task.title}`}>
        <p className="muted small">Only this task moves. Everyone's future turns stay the same.</p>
        <div className="list">
          {members.map((m) => (
            <button key={m.id} className="list-row" disabled={busy || m.id === assignee?.id}
              onClick={async () => {
                if (await run(() => api.reassignTask(task.id, m.id), `Handed to ${m.display_name}`)) setHandOff(false);
              }}>
              <Avatar member={m} />
              <span className="grow">{m.display_name}{m.id === me?.id ? ' (you)' : ''}</span>
              {m.id === assignee?.id && <span className="muted small">Assigned</span>}
            </button>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
