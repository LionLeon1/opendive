import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/global.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CommandBarApp } from './overlay/CommandBarApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <CommandBarApp />
    </ErrorBoundary>
  </React.StrictMode>,
);
