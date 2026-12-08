import type { ISODate } from './dates';
import type { RotationSettings } from './rotation';

export type Kind = 'rice' | 'kitchen' | 'hall' | 'trash';
export const KINDS: Kind[] = ['rice', 'kitchen', 'hall', 'trash'];

export interface Household { id: string; name: string; timezone: string }

export interface Member {
  id: string;
  household_id: string;
  user_id: string | null;
  display_name: string;
  rotation_position: number;
  role: 'admin' | 'member';
  notifications_enabled: boolean;
  muted_kinds: Kind[];
  joined_at: string | null;
}

export interface Settings extends RotationSettings {
  household_id: string;
  generation_horizon_days: number;
  updated_at: string;
}

export interface Schedule {
  id: string;
  kind: Kind;
  title: string;
  rotation: 'rice' | 'cleaning';
  period: 'day' | 'week';
  days_of_week: number[];
  reminder_time: string; // HH:MM:SS, household-local
  active: boolean;
}

export interface Assignment {
  id: string;
  member_id: string;
  source: 'rotation' | 'manual';
  is_current: boolean;
  assigned_by: string | null;
  assigned_at: string;
  replaced_at: string | null;
}

export interface Completion {
  id: string;
  member_id: string;
  completed_by: string | null;
  completed_at: string;
  note: string | null;
}

export interface Task {
  id: string;
  kind: Kind;
  title: string;
  due_date: ISODate;
  period_start: ISODate;
  period_end: ISODate;
  remind_at: string;
  schedule_id: string;
  assignment: Assignment | null;
  history: Assignment[];
  completion: Completion | null;
}

export interface NotificationLog {
  id: string;
  task_id: string | null;
  kind: 'reminder' | 'test';
  status: 'claimed' | 'sent' | 'failed' | 'no_subscription';
  devices_attempted: number;
  devices_succeeded: number;
  error: string | null;
  created_at: string;
  sent_at: string | null;
}

export type TaskStatus = 'done' | 'missed' | 'due' | 'upcoming';

export function taskStatus(t: Task, today: ISODate): TaskStatus {
  if (t.completion) return 'done';
  if (t.period_end < today) return 'missed';
  if (t.period_start <= today) return 'due';
  return 'upcoming';
}

export const KIND_META: Record<Kind, { icon: string; label: string; verb: string }> = {
  rice: { icon: '🍚', label: 'Rice', verb: 'Cook rice' },
  kitchen: { icon: '🧽', label: 'Kitchen', verb: 'Clean the kitchen' },
  hall: { icon: '🧹', label: 'Hall', verb: 'Clean the hall' },
  trash: { icon: '🗑️', label: 'Trash', verb: 'Take out the trash' },
};

export const PERSON_COLORS = ['#5B5BD6', '#E5484D', '#12A594', '#F76B15', '#8E4EC6', '#0090FF', '#D6409F', '#46A758'];
export const colorFor = (position: number) => PERSON_COLORS[(position - 1) % PERSON_COLORS.length];
