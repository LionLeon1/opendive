import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/global.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SettingsApp } from './settings/SettingsApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <SettingsApp />
    </ErrorBoundary>
  </React.StrictMode>,
);
