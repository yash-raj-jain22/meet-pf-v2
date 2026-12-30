import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Provider, useDispatch, useSelector } from 'react-redux';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { Toaster } from 'sonner';
import { store } from '@/store/store';
import { fetchCurrentUser } from '@/store/authSlice';
import { updateMediaPrefs } from '@/store/mediaPrefsSlice';
import { applyThemeToDom, setThemePreference, syncSystemTheme } from '@/store/themeSlice';
import { LoginPage } from '@/pages/LoginPage';
import { RegisterPage } from '@/pages/RegisterPage';
import { ForgotPasswordPage } from '@/pages/ForgotPasswordPage';
import { ResetPasswordPage } from '@/pages/ResetPasswordPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { PreJoinPage } from '@/pages/PreJoinPage';
import { MeetingRoomPage } from '@/pages/MeetingRoomPage';
import { SchedulePage } from '@/pages/SchedulePage';
import { HistoryPage } from '@/pages/HistoryPage';
import { MeetingSummaryPage } from '@/pages/MeetingSummaryPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { AdminPage } from '@/pages/AdminPage';
import { OwnerPortalPage } from '@/pages/OwnerPortalPage';
import { NotificationsPage } from '@/pages/NotificationsPage';
import { RecordingsPage } from '@/pages/RecordingsPage';
import { LegalPage } from '@/pages/LegalPage';
import { PublicHomePage } from '@/pages/PublicHomePage';
import { NewsletterPage } from '@/pages/NewsletterPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 15000,
    },
  },
});

function RequireAuth({ children }) {
  const { user, initialized } = useSelector((s) => s.auth);
  const location = useLocation();

  if (!initialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
        Loading Meridian...
      </div>
    );
  }

  if (!user) {
    return (
      <Navigate
        to={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`}
        replace
      />
    );
  }
  return children;
}

function HomeRoute() {
  const { user, initialized } = useSelector((s) => s.auth);
  if (!initialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
        Loading Meridian...
      </div>
    );
  }
  return user ? <DashboardPage /> : <PublicHomePage />;
}

function RequireOwner({ children }) {
  const { user, initialized } = useSelector((s) => s.auth);
  if (!initialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
        Loading Meridian...
      </div>
    );
  }
  if (!user) return <Navigate to="/login?redirect=/admin" replace />;
  const hasAdminAccess =
    user.role === 'owner' ||
    (Array.isArray(user.permissions) && user.permissions.length > 0);
  if (!hasAdminAccess) return <Navigate to="/" replace />;
  return children;
}

function StrictOwnerControlGate({ children }) {
  const { user, initialized } = useSelector((s) => s.auth);
  if (!initialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#07090F] text-sm text-slate-400">
        Loading...
      </div>
    );
  }
  if (!user || user.role !== 'owner') {
    return <Navigate to="/" replace />;
  }
  return children;
}

function AppShell() {
  const dispatch = useDispatch();
  const { user } = useSelector((s) => s.auth);
  const { preference, reducedMotion } = useSelector((s) => s.theme);

  useEffect(() => {
    dispatch(fetchCurrentUser());
  }, [dispatch]);

  useEffect(() => {
    applyThemeToDom(preference, reducedMotion);
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => dispatch(syncSystemTheme());
    media?.addEventListener?.('change', onChange);
    return () => media?.removeEventListener?.('change', onChange);
  }, [preference, reducedMotion, dispatch]);

  useEffect(() => {
    if (user?.preferences?.appearance?.theme) {
      dispatch(setThemePreference(user.preferences.appearance.theme));
    }
    const autoMinimize = user?.preferences?.meeting?.autoMinimizeOnTabSwitch;
    if (typeof autoMinimize === 'boolean') {
      dispatch(updateMediaPrefs({ autoPipOnTabSwitch: autoMinimize }));
    }
  }, [user, dispatch]);

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/" element={<HomeRoute />} />
          <Route path="/newsletter/verify" element={<NewsletterPage mode="verify" />} />
          <Route path="/newsletter/preferences" element={<NewsletterPage mode="preferences" />} />
          <Route path="/newsletter/unsubscribe" element={<NewsletterPage mode="unsubscribe" />} />
          <Route
            path="/schedule"
            element={
              <RequireAuth>
                <SchedulePage />
              </RequireAuth>
            }
          />
          <Route
            path="/history"
            element={
              <RequireAuth>
                <HistoryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/recordings"
            element={
              <RequireAuth>
                <RecordingsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/notifications"
            element={
              <RequireAuth>
                <NotificationsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/meetings/:code/summary"
            element={
              <RequireAuth>
                <MeetingSummaryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/settings"
            element={
              <RequireAuth>
                <SettingsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin"
            element={
              <RequireOwner>
                <AdminPage />
              </RequireOwner>
            }
          />
          <Route
            path="/owner"
            element={
              <StrictOwnerControlGate>
                <OwnerPortalPage />
              </StrictOwnerControlGate>
            }
          />
          {/* Public Legal & Policy Routes (accessible without authentication) */}
          <Route path="/privacy-policy" element={<LegalPage slug="privacy-policy" />} />
          <Route path="/terms" element={<LegalPage slug="terms" />} />
          <Route path="/recording-policy" element={<LegalPage slug="recording-policy" />} />
          <Route path="/cookie-policy" element={<LegalPage slug="cookie-policy" />} />
          <Route path="/data-deletion" element={<LegalPage slug="data-deletion" />} />
          <Route path="/acceptable-use" element={<LegalPage slug="acceptable-use" />} />
          <Route path="/legal/contact" element={<LegalPage slug="contact" />} />
          <Route path="/legal" element={<Navigate to="/privacy-policy" replace />} />
          {/* Pre-Join and Live Meeting support both authenticated users and invited guests */}
          <Route path="/join/:code" element={<PreJoinPage />} />
          <Route path="/meet/:code" element={<MeetingRoomPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      <Toaster position="top-center" richColors />
    </MotionConfig>
  );
}

export default function App() {
  return (
    <Provider store={store}>
      <QueryClientProvider client={queryClient}>
        <AppShell />
      </QueryClientProvider>
    </Provider>
  );
}
