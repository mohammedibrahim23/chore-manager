import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { colorFor, type Member, type TaskStatus } from '../lib/types';

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) return parts[parts.length - 1]; // "Person 3" → "3"
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('');
}

export function Avatar({ member, size = 32 }: { member: Member | undefined | null; size?: number }) {
  if (!member) return <span className="avatar avatar-empty" style={{ width: size, height: size }}>?</span>;
  return (
    <span className="avatar" title={member.display_name}
      style={{ width: size, height: size, background: colorFor(member.rotation_position), fontSize: size * 0.42 }}>
      {initials(member.display_name)}
    </span>
  );
}

const STATUS_LABEL: Record<TaskStatus, string> = { done: 'Done', missed: 'Missed', due: 'Due', upcoming: 'Upcoming' };
export function StatusPill({ status }: { status: TaskStatus }) {
  return <span className={`pill pill-${status}`}>{STATUS_LABEL[status]}</span>;
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head"><h2>{title}</h2>{action}</div>
      {children}
    </section>
  );
}

export function Empty({ icon, children }: { icon: string; children: ReactNode }) {
  return <div className="empty"><div className="empty-icon">{icon}</div><div>{children}</div></div>;
}

export function Spinner({ label }: { label?: string }) {
  return <div className="spinner-wrap"><div className="spinner" />{label && <span>{label}</span>}</div>;
}

export function Sheet({ open, onClose, title, children }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grabber" />
        <h3 className="sheet-title">{title}</h3>
        {children}
      </div>
    </div>
  );
}

interface Toast { id: number; text: string; tone: 'ok' | 'error' }
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'error') => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 5000 : 2500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast toast-${t.tone}`}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Wrap an async action: disables while running, toasts errors. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    try {
      await fn();
      if (success) toast(success);
      return true;
    } catch (e) {
      toast((e as Error).message, 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { busy, run };
}
