import { useState } from 'react';
import { api } from '../lib/api';
import { formatDayLabel, isoWeekday } from '../lib/dates';
import { supabase } from '../lib/supabase';
import { useHousehold } from '../hooks/household';
import { useAction } from '../components/ui';

export const PENDING_INVITE_KEY = 'chores.pendingInvite';

export function Onboarding() {
  const { reload } = useHousehold();
  const { busy, run } = useAction();
  const [mode, setMode] = useState<'join' | 'create'>(() => (sessionStorage.getItem(PENDING_INVITE_KEY) ? 'join' : 'create'));
  const [code, setCode] = useState(() => sessionStorage.getItem(PENDING_INVITE_KEY) ?? '');
  const [name, setName] = useState('Our Place');
  const [slot, setSlot] = useState(1);
  const [start, setStart] = useState('2026-12-07');
  const startOk = isoWeekday(start) === 1;

  return (
    <div className="auth">
      <div className="auth-hero">
        <h1>Set up your household</h1>
        <p className="muted">One person creates it; the other four join with their invite codes.</p>
      </div>
      <div className="card form">
        <div className="segmented">
          <button type="button" className={mode === 'join' ? 'on' : ''} onClick={() => setMode('join')}>Join with code</button>
          <button type="button" className={mode === 'create' ? 'on' : ''} onClick={() => setMode('create')}>Create household</button>
        </div>

        {mode === 'join' ? (
          <>
            <label>Invite code
              <input className="code-input" autoCapitalize="characters" autoComplete="off" maxLength={9}
                placeholder="ABCD2345" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
            </label>
            <button className="btn btn-primary btn-block" disabled={busy || code.replace(/\W/g, '').length < 8}
              onClick={() => run(async () => {
                await api.claimInvite(code);
                sessionStorage.removeItem(PENDING_INVITE_KEY);
                await reload();
              }, 'Welcome home!')}>
              Join household
            </button>
          </>
        ) : (
          <>
            <label>Household name<input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
            <label>Your rotation slot
              <select value={slot} onChange={(e) => setSlot(Number(e.target.value))}>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Person {n}</option>)}
              </select>
            </label>
            <label>Week 1 starts (Monday)
              <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            {!startOk && <p className="notice notice-error">Pick a Monday.</p>}
            <p className="muted small">
              Rice: Person 1 cooks on {startOk ? formatDayLabel(start) : 'the first Monday'}, then Person 2–5 through Friday.
              Cleaning: Person 1 has week 1, Person 2 week 2, and so on. Times are in Central Time (America/Chicago).
            </p>
            <button className="btn btn-primary btn-block" disabled={busy || !startOk || !name.trim()}
              onClick={() => run(async () => { await api.createHousehold(name, slot, start); await reload(); }, 'Household created')}>
              Create household
            </button>
          </>
        )}
      </div>
      <button className="btn btn-ghost" onClick={() => supabase.auth.signOut()}>Sign out</button>
    </div>
  );
}
