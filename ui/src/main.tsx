import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

if (import.meta.env.VITE_LUMEN_MOCK_CORE === '1') {
  const { installMockCore } = await import('./dev/mockCore');
  installMockCore();
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
