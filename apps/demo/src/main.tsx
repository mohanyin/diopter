import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// DM Sans for the UI (self-hosted: the CSP allows fonts from 'self' only), with its optical-size axis.
import '@fontsource-variable/dm-sans/opsz.css';
import { App } from './App';
import './styles/global.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing from index.html');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
