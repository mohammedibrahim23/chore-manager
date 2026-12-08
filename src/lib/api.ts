import { supabase } from './supabase';
import type { ISODate } from './dates';
import type { Assignment, Completion, Kind, Task } from './types';

async function rpc<T = void>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const api = {
  createHousehold: (name: string, myPosition: number, startMonday: ISODate) =>
    rpc<string>('create_household', {
      p_name: name, p_my_position: myPosition, p_member_count: 5,
      p_start_monday: startMonday, p_timezone: 'America/Chicago',
    }),
  claimInvite: (code: string) => rpc<string>('claim_invite', { p_code: code }),
  regenerateInvite: (memberId: string) => rpc<string>('regenerate_invite', { p_member: memberId }),
  releaseMember: (memberId: string) => rpc<string>('release_member', { p_member: memberId }),
  updateMember: (memberId: string, displayName: string | null, role: 'admin' | 'member' | null = null) =>
    rpc('update_member', { p_member: memberId, p_display_name: displayName, p_role: role }),
  completeTask: (taskId: string, note?: string) => rpc('complete_task', { p_task: taskId, p_note: note ?? null }),
  undoCompletion: (taskId: string) => rpc('undo_completion', { p_task: taskId }),
  reassignTask: (taskId: string, memberId: string) => rpc('reassign_task', { p_task: taskId, p_member: memberId }),
  updateRotationSettings: (householdId: string, s: {
    rice_start_date: ISODate; rice_start_position: number;
    cleaning_start_date: ISODate; cleaning_start_position: number; generation_horizon_days: number;
  }) => rpc<number>('update_rotation_settings', {
    p_household: householdId,
    p_rice_start_date: s.rice_start_date, p_rice_start_position: s.rice_start_position,
    p_cleaning_start_date: s.cleaning_start_date, p_cleaning_start_position: s.cleaning_start_position,
    p_generation_horizon_days: s.generation_horizon_days,
  }),
  updateSchedule: (scheduleId: string, reminderTime: string, active: boolean) =>
    rpc('update_schedule', { p_schedule: scheduleId, p_reminder_time: reminderTime, p_active: active }),
  setNotificationPrefs: (enabled: boolean, muted: Kind[]) =>
    rpc('set_notification_prefs', { p_enabled: enabled, p_muted_kinds: muted }),
  registerPush: (endpoint: string, p256dh: string, auth: string) =>
    rpc<string>('register_push_subscription', {
      p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_user_agent: navigator.userAgent,
    }),
  unregisterPush: (endpoint: string) => rpc('unregister_push_subscription', { p_endpoint: endpoint }),
};

const TASK_SELECT = `id, kind, title, due_date, period_start, period_end, remind_at, schedule_id,
  task_assignments (id, member_id, source, is_current, assigned_by, assigned_at, replaced_at),
  task_completions (id, member_id, completed_by, completed_at, note)`;

type TaskRow = Omit<Task, 'assignment' | 'history' | 'completion'> & {
  task_assignments: Assignment[];
  task_completions: Completion | Completion[] | null;
};

export async function fetchTasks(householdId: string, from: ISODate, to: ISODate): Promise<Task[]> {
  const { data, error } = await supabase
    .from('tasks')
    .select(TASK_SELECT)
    .eq('household_id', householdId)
    .gte('due_date', from)
    .lte('due_date', to)
    .order('due_date')
    .order('kind');
  if (error) throw new Error(error.message);
  return (data as unknown as TaskRow[]).map(({ task_assignments, task_completions, ...t }) => {
    const history = [...task_assignments].sort((a, b) => a.assigned_at.localeCompare(b.assigned_at));
    const completion = Array.isArray(task_completions) ? task_completions[0] ?? null : task_completions;
    return { ...t, history, assignment: history.find((a) => a.is_current) ?? null, completion };
  });
}
