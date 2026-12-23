import { Plug } from 'lucide-react';
import { useEffect } from 'react';
import { LockScreen } from './components/LockScreen.tsx';
import { Shell } from './components/Shell.tsx';
import { Button, Empty, Loading, Toaster } from './components/ui.tsx';
import { ApiError } from './lib/errors.ts';
import { useActivityPing, useAppState, useRoute, useSyncOnChange } from './lib/hooks.ts';
import { DashboardPage } from './pages/Dashboard.tsx';
import { GasPage } from './pages/Gas.tsx';
import { HistoryPage } from './pages/History.tsx';
import { JobPage } from './pages/JobPage.tsx';
import { PortfolioPage } from './pages/Portfolio.tsx';
import { SettingsPage } from './pages/Settings.tsx';
import { TransferPage } from './pages/Transfer.tsx';
import { WalletsPage } from './pages/Wallets.tsx';
import { say, tr, useLang } from './lib/i18n.ts';
import { WEB } from './lib/version.ts';

function Page() {
  const { page, param } = useRoute();
  switch (page) {
    case 'wallets':
      return <WalletsPage />;
    case 'portfolio':
      return <PortfolioPage />;
    case 'transfer':
      return <TransferPage />;
    case 'gas':
      return <GasPage />;
    case 'history':
      return <HistoryPage />;
    case 'jobs':
      return param ? <JobPage key={param} id={param} /> : <HistoryPage />;
    case 'settings':
      return <SettingsPage />;
    default:
      return <DashboardPage />;
  }
}

/** In the web version the batch runs in this tab, so the browser asks before closing it in the middle of a batch. */
function useAskBeforeClosing(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const ask = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [active]);
}

export function App() {
  // Changing the language draws the whole tree again without remounting, so typed input is kept.
  useLang();
  const { data: state, error } = useAppState();
  useSyncOnChange(state);
  useActivityPing();
  useAskBeforeClosing(WEB && Boolean(state?.activeJobId));

  if (!state) {
    return (
      <main className="grid min-h-screen place-items-center">
        {error ? (
          <Empty
            icon={Plug}
            title={error instanceof ApiError && error.code === 'OTHER_TAB' ? tr('This tool is already open in another tab') : tr('Cannot reach the app')}
          >
            {say(error.message)}
            {WEB && (
              <Button className="mx-auto mt-4" onClick={() => location.reload()}>
                {tr('Try again')}
              </Button>
            )}
          </Empty>
        ) : (
          <Loading />
        )}
      </main>
    );
  }
  return (
    <>
      {state.vault.locked ? (
        <LockScreen />
      ) : (
        <Shell offline={error !== null}>
          <Page />
        </Shell>
      )}
      <Toaster />
    </>
  );
}
