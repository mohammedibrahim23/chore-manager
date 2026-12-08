import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { isConfigured } from './lib/supabase';
import { syncPushSubscription } from './lib/push';
import { AuthProvider, useAuth } from './hooks/auth';
import { HouseholdProvider, useHousehold } from './hooks/household';
import { TabBar } from './components/TabBar';
import { Spinner, ToastProvider } from './components/ui';
import { SignIn } from './screens/SignIn';
import { Onboarding, PENDING_INVITE_KEY } from './screens/Onboarding';
import { Dashboard } from './screens/Dashboard';
import { MyTasks } from './screens/MyTasks';
import { Week } from './screens/Week';
import { Rotation } from './screens/Rotation';
import { History } from './screens/History';
import { Notifications } from './screens/Notifications';
import { Admin } from './screens/Admin';
import { More } from './screens/More';

function JoinLink() {
  const { code } = useParams();
  if (code) sessionStorage.setItem(PENDING_INVITE_KEY, code.toUpperCase());
  return <Navigate to="/" replace />;
}

function Shell() {
  const { session, loading: authLoading } = useAuth();
  const { loading, household, me, error } = useHousehold();

  useEffect(() => { if (me) syncPushSubscription().catch(() => undefined); }, [me]);

  if (authLoading || (session && loading)) return <Spinner label="Loading…" />;
  if (!session) return <SignIn />;
  if (error) return <div className="screen"><p className="notice notice-error">{error}</p></div>;
  if (!household) return <Onboarding />;

  return (
    <>
      <main className="main">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/mine" element={<MyTasks />} />
          <Route path="/week" element={<Week />} />
          <Route path="/calendar" element={<Rotation />} />
          <Route path="/history" element={<History />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="/more" element={<More />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <TabBar />
    </>
  );
}

function NotConfigured() {
  return (
    <div className="auth">
      <div className="card">
        <h1>Almost there</h1>
        <p>This build is not connected to Supabase. Set <code>VITE_SUPABASE_URL</code>, <code>VITE_SUPABASE_ANON_KEY</code> and{' '}
          <code>VITE_VAPID_PUBLIC_KEY</code> (see <code>.env.example</code> and the README), then rebuild.</p>
      </div>
    </div>
  );
}

export function App() {
  if (!isConfigured) return <NotConfigured />;
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <HouseholdProvider>
            <Routes>
              <Route path="/join/:code" element={<JoinLink />} />
              <Route path="*" element={<Shell />} />
            </Routes>
          </HouseholdProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
