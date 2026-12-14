import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './styles.css';

/**
 * Another program that used this address before (for example a development server on port 3000) may
 * have left a service worker in the browser. It could read or change every page of this app.
 */
async function removeForeignServiceWorkers(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const workers = await navigator.serviceWorker.getRegistrations();
  const removed = await Promise.all(workers.map((w) => w.unregister()));
  if (removed.some(Boolean) && navigator.serviceWorker.controller) location.reload();
}
void removeForeignServiceWorkers().catch(() => undefined);

const client = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 2000 } } });

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </QueryClientProvider>
  </StrictMode>,
);
