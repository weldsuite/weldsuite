import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { WeldAppGate, WeldAppProvider } from '@weldsuite/app-sdk/react';
import { LoadingState } from '@weldsuite/app-sdk/ui';
// The platform's components and design tokens; inside WeldSuite the host
// pushes the live theme and palette over them.
import '@weldsuite/app-sdk/ui/styles.css';
import App from './App';
import { messagesFor } from './strings';
import './styles.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Missing #root element');
}

createRoot(rootElement).render(
  <StrictMode>
    {/*
      localDev + Vite DEV: opening http://localhost:5173/ works without the
      platform iframe (mock host + in-memory storage + banner). When
      `weld app dev` embeds this server in WeldSuite, the real host still wins.
      Also: ?weldLocal=1 or window.__WELD_LOCAL_DEV__ = true
    */}
    <WeldAppProvider localDev={import.meta.env.DEV} local={{ appCode: '{{APP_CODE}}' }}>
      {/* Until WeldSuite sends the member's language, the browser's stands in. */}
      <WeldAppGate fallback={<LoadingState label={messagesFor(navigator.language).loading} />}>
        <App />
      </WeldAppGate>
    </WeldAppProvider>
  </StrictMode>,
);
