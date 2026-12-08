import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { fetchTasks } from '../lib/api';
import { todayIn, type ISODate } from '../lib/dates';
import { supabase } from '../lib/supabase';
import type { Household, Member, Schedule, Settings, Task } from '../lib/types';
import { useAuth } from './auth';

const MEMBER_COLS = 'id, household_id, user_id, display_name, rotation_position, role, notifications_enabled, muted_kinds, joined_at';

interface HouseholdValue {
  loading: boolean;
  error: string | null;
  household: Household | null;
  me: Member | null;
  members: Member[];
  memberById: Map<string, Member>;
  settings: Settings | null;
  schedules: Schedule[];
  today: ISODate;
  /** Increments whenever any roommate changes something (Supabase Realtime). */
  version: number;
  reload: () => Promise<void>;
}

const Ctx = createContext<HouseholdValue | null>(null);

export function HouseholdProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [household, setHousehold] = useState<Household | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [version, setVersion] = useState(0);
  const [today, setToday] = useState<ISODate>(() => todayIn('America/Chicago'));

  const load = useCallback(async () => {
    if (!userId) { setLoading(false); return; }
    setError(null);
    const mine = await supabase.from('household_members').select('household_id').eq('user_id', userId).maybeSingle();
    if (mine.error) { setError(mine.error.message); setLoading(false); return; }
    if (!mine.data) { setHousehold(null); setMembers([]); setLoading(false); return; }
    const hid = mine.data.household_id as string;
    const [h, m, s, sch] = await Promise.all([
      supabase.from('households').select('id, name, timezone').eq('id', hid).single(),
      supabase.from('household_members').select(MEMBER_COLS).eq('household_id', hid).order('rotation_position'),
      supabase.from('household_settings').select('*').eq('household_id', hid).single(),
      supabase.from('recurring_schedules').select('id, kind, title, rotation, period, days_of_week, reminder_time, active').eq('household_id', hid),
    ]);
    const err = h.error ?? m.error ?? s.error ?? sch.error;
    if (err) { setError(err.message); setLoading(false); return; }
    setHousehold(h.data as Household);
    setMembers(m.data as Member[]);
    setSettings(s.data as Settings);
    const order = ['rice', 'kitchen', 'hall', 'trash'];
    setSchedules((sch.data as Schedule[]).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)));
    setToday(todayIn((h.data as Household).timezone));
    setLoading(false);
  }, [userId]);

  useEffect(() => { setLoading(true); void load(); }, [load]);

  // Live sync: any change by any roommate refreshes every open screen.
  useEffect(() => {
    if (!household) return;
    let timer: number | undefined;
    const bump = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { setVersion((v) => v + 1); void load(); }, 150);
    };
    const channel = supabase.channel(`household:${household.id}`);
    for (const table of ['tasks', 'task_assignments', 'task_completions', 'household_members', 'household_settings', 'recurring_schedules']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `household_id=eq.${household.id}` }, bump);
    }
    channel.subscribe();
    // iOS suspends Home Screen apps in the background; catch up when reopened.
    const onVisible = () => { if (document.visibilityState === 'visible') bump(); };
    document.addEventListener('visibilitychange', onVisible);
    const clock = window.setInterval(() => setToday(todayIn(household.timezone)), 60_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(clock);
      document.removeEventListener('visibilitychange', onVisible);
      void supabase.removeChannel(channel);
    };
  }, [household, load]);

  const value = useMemo<HouseholdValue>(() => ({
    loading, error, household, members, settings, schedules, today, version,
    me: members.find((m) => m.user_id === userId) ?? null,
    memberById: new Map(members.map((m) => [m.id, m])),
    reload: async () => { await load(); setVersion((v) => v + 1); },
  }), [loading, error, household, members, settings, schedules, today, version, userId, load]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useHousehold(): HouseholdValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useHousehold must be used inside HouseholdProvider');
  return v;
}

/** Tasks in [from, to], refreshed live. */
export function useTasks(from: ISODate, to: ISODate) {
  const { household, version } = useHousehold();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!household) return;
    let cancelled = false;
    fetchTasks(household.id, from, to)
      .then((t) => { if (!cancelled) { setTasks(t); setError(null); } })
      .catch((e: Error) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [household, from, to, version]);
  return { tasks, error };
}
