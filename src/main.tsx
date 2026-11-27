import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import App from './App';
import MobileApp from './pages/Mobile';
import { AppProvider } from './context/AppContext';
import { startDesktopBridge } from './lib/desktopBridge';
import { registerServiceWorker } from './lib/mobile/notify';
import './index.css';
import 'highlight.js/styles/atom-one-dark.css';

// Inside the Tauri shell, keep the native host channel open for tool calls.
startDesktopBridge();

// The phone companion has its own shell: it authenticates with a paired device
// token instead of the desktop's cookie session, so it must not mount the
// desktop AppProvider (which assumes that session exists).
const isMobileApp = window.location.pathname === '/m' || window.location.pathname.startsWith('/m/');

if (isMobileApp) {
  void registerServiceWorker();
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <BrowserRouter>
      {isMobileApp ? (
        <MobileApp />
      ) : (
        <AppProvider>
          <App />
        </AppProvider>
      )}
    </BrowserRouter>
  </React.StrictMode>,
);
