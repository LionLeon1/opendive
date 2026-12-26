import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/global.css';
import { CommandBarApp } from './overlay/CommandBarApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <CommandBarApp />
  </React.StrictMode>,
);
