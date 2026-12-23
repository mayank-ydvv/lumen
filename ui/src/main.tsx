import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CrashScreen } from './crash/CrashScreen';
import { watchWindowErrors } from './ipc/about';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

if (import.meta.env.VITE_LUMEN_MOCK_CORE === '1') {
  const { installMockCore } = await import('./dev/mockCore');
  installMockCore();
  // Lets browser checks reach the live terminals (design/testing builds only).
  const { openSessions } = await import('./terminal/registry');
  Object.assign(window, { __lumenSessions: openSessions });
}

watchWindowErrors();
createRoot(root).render(
  <StrictMode>
    <CrashScreen>
      <App />
    </CrashScreen>
  </StrictMode>,
);
