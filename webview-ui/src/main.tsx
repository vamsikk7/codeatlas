import './wsBridge'; // Must be first — sets up window.vscodeApi shim in browser mode
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// Crash reporting (Sentry) is opt-in (D-2, 2026-12-28): it is started by App
// only when the host's workspaceInfo reports telemetryEnabled, never at boot.

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>
);
