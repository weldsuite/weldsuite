import React from 'react';
import ReactDOM from 'react-dom/client';
// First: listens for the SDK's weld:init (with the visitor's identity) before React mounts.
import './lib/sdk-bridge';
import { App } from './App';
import { loadLanguage } from './lib/i18n';
import './styles/globals.css';

// The visitor's language is downloaded before the first render, so no text changes language on screen.
void loadLanguage().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
});
