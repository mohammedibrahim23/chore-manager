import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { useAction } from '../components/ui';

export function SignIn() {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const { busy, run } = useAction();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    void run(async () => {
      if (mode === 'in') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
        if (!data.session) setNotice('Account created. Confirm your email address, then sign in here.');
      }
    });
  };

  return (
    <div className="auth">
      <div className="auth-hero">
        <img src="/icons/icon-192.png" alt="" width="72" height="72" className="auth-logo" />
        <h1>Chores</h1>
        <p className="muted">Rice nights, cleaning weeks and trash days for your household.</p>
      </div>
      <form className="card form" onSubmit={submit}>
        <div className="segmented">
          <button type="button" className={mode === 'in' ? 'on' : ''} onClick={() => setMode('in')}>Sign in</button>
          <button type="button" className={mode === 'up' ? 'on' : ''} onClick={() => setMode('up')}>Create account</button>
        </div>
        <label>Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>Password
          <input type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} minLength={8} required
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {notice && <p className="notice">{notice}</p>}
        <button className="btn btn-primary btn-block" disabled={busy}>{mode === 'in' ? 'Sign in' : 'Create account'}</button>
      </form>
    </div>
  );
}
