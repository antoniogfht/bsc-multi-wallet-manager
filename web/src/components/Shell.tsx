import { ArrowLeftRight, Coins, Fuel, History, Languages, LayoutDashboard, Lock, Settings, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../lib/api.ts';
import { gwei } from '../lib/format.ts';
import { useAction, useNow, useReadyState, useRoute } from '../lib/hooks.ts';
import { say, setLang, tr, useLang } from '../lib/i18n.ts';
import type { UiText } from '../lib/i18n.ts';
import { WEB } from '../lib/version.ts';
import { Button, cx, Dialog, Notice, ProgressBar, Status } from './ui.tsx';

const NAV: [page: string, label: UiText, icon: LucideIcon][] = [
  ['dashboard', 'Dashboard', LayoutDashboard],
  ['wallets', 'Wallets', Wallet],
  ['portfolio', 'Token portfolio', Coins],
  ['transfer', 'Batch transfer', ArrowLeftRight],
  ['gas', 'Gas Manager', Fuel],
  ['history', 'Transaction history', History],
  ['settings', 'Settings', Settings],
];

/** Right below Settings. One click switches between English and Vietnamese. */
function LanguageButton() {
  const lang = useLang();
  // Written in the language it switches to, so people who cannot read the current one understand it.
  const other = lang === 'vi' ? 'Switch to English' : 'Chuyển sang tiếng Việt';
  return (
    <button
      type="button"
      title={other}
      aria-label={`${tr('Language')}: ${lang.toUpperCase()}. ${other}`}
      onClick={() => setLang(lang === 'vi' ? 'en' : 'vi')}
      className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-dim transition-colors hover:bg-raised/60 hover:text-ink"
    >
      <Languages size={17} className="shrink-0" />
      <span className="max-lg:hidden">{tr('Language')}</span>
      <span className="ml-auto flex gap-1 text-xs max-lg:hidden">
        {(['en', 'vi'] as const).map((l) => (
          <span key={l} className={cx('rounded px-1.5 py-0.5', l === lang ? 'bg-accent/15 font-semibold text-accent' : 'text-faint')}>
            {l.toUpperCase()}
          </span>
        ))}
      </span>
    </button>
  );
}

function LockButton() {
  const state = useReadyState();
  const now = useNow(1000);
  const { busy, run } = useAction();
  const [asking, setAsking] = useState(false);
  const { vault, activeJobId } = state;
  if (vault.keysInMemory === 0) return <Status tone="mute">{tr('No keys in RAM')}</Status>;

  const left = vault.autoLockAt ? Math.max(0, Math.round((vault.autoLockAt - now) / 1000)) : null;
  const lock = (force: boolean): void => {
    setAsking(false);
    void run(() => api.lock(force), tr('Private keys removed from memory'));
  };
  // A temporary session has no saved copy: locking means importing everything again.
  const needsConfirm = activeJobId !== null || !vault.encrypted;
  return (
    <>
      <Button
        icon={Lock}
        busy={busy}
        onClick={() => (needsConfirm ? setAsking(true) : lock(false))}
        title={left === null ? tr('Auto-lock is paused while transactions are running') : tr('Locks automatically when idle')}
      >
        {tr('Lock wallets')}
        {left !== null && (
          <span className="num text-faint">
            {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
          </span>
        )}
      </Button>
      {asking && (
        <Dialog
          title={tr('Lock wallets?')}
          onClose={() => setAsking(false)}
          footer={
            <>
              <Button onClick={() => setAsking(false)}>{tr('Not now')}</Button>
              <Button tone="primary" onClick={() => lock(activeJobId !== null)}>
                {tr('Lock wallets')}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <p>{tr('{0} private {0|key|keys} will be removed from memory.', vault.keysInMemory)}</p>
            {activeJobId && (
              <Notice tone="warn">
                {vault.encrypted
                  ? tr('The running batch will pause. Unlock again and click Resume to finish it.')
                  : tr('The running batch will pause. Import the keys again and click Resume to finish it.')}
              </Notice>
            )}
            {!vault.encrypted && (
              <Notice tone="warn">
                {tr('You are in a temporary session, so the private keys will be gone from the app for good. The address list is kept.')}
              </Notice>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}

/** The web version was first published here. It stays open for people who saved wallets at this address. */
const OLD_ADDRESS = window.location.hostname === 'bsc-wallet-manager.pages.dev';

export function Shell({ children, offline }: { children: ReactNode; offline: boolean }) {
  const state = useReadyState();
  const { page, param } = useRoute();
  // Block body on purpose: scrollTo returns a Promise in new Chrome versions, which React would take for a cleanup function.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page, param]);
  const active = page === 'jobs' ? 'history' : page;
  const { network, networkStatus: net, scan } = state;

  return (
    <div className="flex min-h-screen">
      <nav aria-label={tr('Main pages')} className="sticky top-0 flex h-screen w-56 shrink-0 flex-col border-r border-line bg-surface max-lg:w-15">
        <div className="flex items-center gap-2.5 px-4 py-4">
          <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="size-7" />
          <span className="leading-tight font-semibold max-lg:hidden">
            EVM Multi-Wallet
            <br />
            Manager
          </span>
        </div>
        <ul className="flex-1 space-y-0.5 px-2">
          {NAV.map(([id, label, Icon]) => (
            <li key={id}>
              <a
                href={`#/${id}`}
                title={tr(label)}
                aria-current={active === id ? 'page' : undefined}
                className={cx(
                  'flex items-center gap-2.5 rounded-md px-3 py-2 transition-colors',
                  active === id ? 'bg-raised font-semibold text-ink' : 'text-dim hover:bg-raised/60 hover:text-ink',
                )}
              >
                <Icon size={17} className={active === id ? 'text-accent' : ''} />
                <span className="max-lg:hidden">{tr(label)}</span>
              </a>
            </li>
          ))}
          <li>
            <LanguageButton />
          </li>
        </ul>
        <p className="px-4 py-3 text-xs text-faint max-lg:hidden">{tr('v{0}, running locally', state.version)}</p>
      </nav>

      <div className="min-w-0 flex-1">
        <div className="sticky top-0 z-10 flex min-h-[57px] flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-line bg-canvas px-6 py-2.5">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <a
              href="#/dashboard"
              title={tr('Change the network on the Dashboard')}
              className={cx('rounded px-2 py-0.5 font-semibold hover:underline', network.isTest ? 'bg-info/15 text-info' : 'bg-accent/15 text-accent')}
            >
              {network.isTest ? tr('TEST: ') : ''}
              {say(network.name)}
            </a>
            {offline ? (
              <Status tone="bad">{tr('App connection lost')}</Status>
            ) : net.checkedAt === null ? (
              <Status tone="mute">{tr('Checking RPC')}</Status>
            ) : net.connected ? (
              <Status tone="good">
                Block <span className="num">{net.blockNumber}</span>
              </Status>
            ) : (
              <Status tone="bad">{tr('No RPC connection')}</Status>
            )}
            {net.gasPrice && <span className="num text-dim">Gas {gwei(net.gasPrice)} gwei</span>}
          </div>
          <LockButton />
        </div>
        {WEB && (
          <p className="border-b border-line px-6 py-2 text-[13px] text-dim">
            {state.activeJobId
              ? tr('Keep this tab open until the batch is done. If it closes, open the page again, load the keys and click Resume.')
              : OLD_ADDRESS
                ? tr('Transactions use real assets and cannot be reversed. Try one wallet with a small amount first.')
                : tr('Transactions use real assets and cannot be reversed. Try one wallet with a small amount first. Enter private keys only at evm-wallet-manager.pages.dev.')}
          </p>
        )}
        {WEB && OLD_ADDRESS && (
          <div className="border-b border-line px-6 py-3">
            <Notice tone="info" title={tr('This app has a new address: evm-wallet-manager.pages.dev')}>
              {tr('Wallets and history saved at this old address stay here, they do not move by themselves. To switch, import your private keys at the new address. After that, delete the encrypted vault here in Settings.')}{' '}
              <a href="https://evm-wallet-manager.pages.dev/app/" className="underline hover:text-ink">
                evm-wallet-manager.pages.dev/app/
              </a>
            </Notice>
          </div>
        )}
        {scan.running && (
          <div className="border-b border-line px-6 py-2" role="status">
            <div className="mb-1.5 flex justify-between text-[13px] text-dim">
              <span>{say(scan.phase)}</span>
              {scan.total > 0 && (
                <span className="num">
                  {scan.done}/{scan.total}
                </span>
              )}
            </div>
            <ProgressBar value={scan.done} total={scan.total} label={tr('Balance scan progress')} />
          </div>
        )}
        {state.activeJobId && page !== 'jobs' && (
          <a href={`#/jobs/${state.activeJobId}`} className="flex items-center gap-2 border-b border-line bg-raised px-6 py-2 hover:text-accent">
            <Status tone="info">{tr('A batch is running')}</Status>
            <span className="underline">{tr('View progress')}</span>
          </a>
        )}
        <main className="mx-auto max-w-[1440px] px-6 py-6">{children}</main>
      </div>
    </div>
  );
}
