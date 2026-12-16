import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { installApiClient } from './apiClient'

installApiClient()

// Prevent noisy crashes from stale cached chunks / unhandled async failures.
window.addEventListener('unhandledrejection', (event) => {
  console.error('[unhandledrejection]', event.reason);
  event.preventDefault();
});
window.addEventListener('error', (event) => {
  console.error('[window.error]', event.error || event.message);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
