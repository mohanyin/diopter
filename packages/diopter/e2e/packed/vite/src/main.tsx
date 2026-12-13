import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Demo } from './Demo';

const interaction = location.pathname.startsWith('/drag') ? 'drag' : 'follow';
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Demo interaction={interaction} />
    </StrictMode>,
  );
}
