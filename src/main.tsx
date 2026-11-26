import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AppProvider } from './context/AppContext';
import { startDesktopBridge } from './lib/desktopBridge';
import './index.css';
import 'highlight.js/styles/atom-one-dark.css';

// Inside the Tauri shell, keep the native host channel open for tool calls.
startDesktopBridge();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <BrowserRouter>
      <AppProvider>
        <App />
      </AppProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
