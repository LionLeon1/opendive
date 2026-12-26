import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/global.css';
import { SettingsApp } from './settings/SettingsApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <SettingsApp />
  </React.StrictMode>,
);
