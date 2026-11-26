import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Shell } from './components/Shell';
import { VoiceActivationProvider } from './components/VoiceActivation';
import { AICore } from './components/AICore';
import { Splash } from './components/Splash';
import { Onboarding } from './components/Onboarding';
import { useApp } from './context/AppContext';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Chat = lazy(() => import('./pages/Chat'));
const MemoryPage = lazy(() => import('./pages/MemoryPage'));
const Productivity = lazy(() => import('./pages/Productivity'));
const Developer = lazy(() => import('./pages/Developer'));
const Desktop = lazy(() => import('./pages/Desktop'));
const Settings = lazy(() => import('./pages/Settings'));

function LoadingScreen() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6">
      <AICore state="thinking" size={260} />
      <p className="font-tech text-[11px] uppercase tracking-[0.34em] text-muted">Initializing E.D.I.T.H.</p>
    </div>
  );
}

function RouteFallback() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <div className="flex items-center gap-3 font-tech text-[11px] uppercase tracking-[0.24em] text-muted">
        <span className="h-1.5 w-1.5 animate-ping rounded-full bg-cyan" /> Loading module
      </div>
    </div>
  );
}

function StartupRedirect() {
  const { prefs } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const applied = useRef(false);

  useEffect(() => {
    if (applied.current || !prefs) return;
    applied.current = true;
    if (prefs.general.startupPage === 'chat' && location.pathname === '/') {
      navigate('/chat', { replace: true });
    }
  }, [location.pathname, navigate, prefs]);

  return null;
}

export default function App() {
  const { loading, bootError, prefs } = useApp();
  const [splashDone, setSplashDone] = useState(false);
  const finishSplash = useCallback(() => setSplashDone(true), []);

  // The boot animation always plays first; the app waits for both the splash
  // and the initial status/settings fetch before showing anything else.
  if (!splashDone) return <Splash onDone={finishSplash} />;

  if (loading) return <LoadingScreen />;

  if (bootError) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="panel w-full max-w-md p-6 text-center">
          <h1 className="font-tech text-lg text-neg">Connection failure</h1>
          <p className="mt-2 text-sm text-muted">
            E.D.I.T.H. could not reach its backend. Confirm the server is running and reload.
          </p>
          <p className="mt-3 rounded border border-neg/20 bg-neg/10 p-2 font-mono text-[11px] text-neg/90">{bootError}</p>
          <button type="button" className="btn-primary mt-4" onClick={() => window.location.reload()}>
            Retry connection
          </button>
        </div>
      </div>
    );
  }

  // First run: guided setup for name, API key and preferences.
  if (prefs && !prefs.general.onboarded) return <Onboarding />;

  return (
    <VoiceActivationProvider>
      <Shell>
        <StartupRedirect />
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/chat" element={<Chat />} />
            <Route path="/chat/:conversationId" element={<Chat />} />
            <Route path="/memory" element={<MemoryPage />} />
            <Route path="/productivity" element={<Productivity />} />
            <Route path="/developer" element={<Developer />} />
            <Route path="/desktop" element={<Desktop />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Shell>
    </VoiceActivationProvider>
  );
}
