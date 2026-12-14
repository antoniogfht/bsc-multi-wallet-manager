import { Lock } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { useAction, useNow, useReadyState } from '../lib/hooks.ts';
import { tr } from '../lib/i18n.ts';
import { Button, Dialog, Field, Notice, TextInput } from './ui.tsx';

export function LockScreen() {
  const { vault, interruptedJobIds, dashboard } = useReadyState();
  const now = useNow(1000);
  const { busy, run } = useAction();
  const [password, setPassword] = useState('');
  const [destroying, setDestroying] = useState(false);
  const [typed, setTyped] = useState('');
  const wait = vault.unlockBlockedUntil ? Math.ceil((vault.unlockBlockedUntil - now) / 1000) : 0;

  return (
    <main className="grid min-h-screen place-items-center px-4">
      <form
        className="w-full max-w-sm rounded-lg border border-line bg-surface p-6"
        onSubmit={(e) => {
          e.preventDefault();
          const value = password;
          setPassword('');
          void run(() => api.unlock(value), (r) => tr('Unlocked {0} {0|wallet|wallets}', r.keys));
        }}
      >
        <div className="mb-5 flex items-center gap-3">
          <Lock size={20} className="text-accent" />
          <div>
            <h1 className="text-lg font-semibold">{tr('The vault is locked')}</h1>
            <p className="text-dim">{tr('{0} {0|wallet|wallets} in the list', dashboard.walletCount)}</p>
          </div>
        </div>
        {interruptedJobIds.length > 0 && (
          <div className="mb-4">
            <Notice tone="warn">{tr('{0} {0|batch was|batches were} interrupted. Unlock to continue.', interruptedJobIds.length)}</Notice>
          </div>
        )}
        <Field label={tr('Password')} error={wait > 0 ? tr('Too many wrong attempts, try again in {0} {0|second|seconds}', wait) : null}>
          {(id) => (
            <TextInput
              id={id}
              type="password"
              autoFocus
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" tone="primary" className="mt-4 w-full" busy={busy} disabled={password === '' || wait > 0}>
          {tr('Unlock')}
        </Button>
        <button type="button" className="mt-4 text-[13px] text-faint underline hover:text-dim" onClick={() => setDestroying(true)}>
          {tr('Forgot password')}
        </button>
      </form>
      {destroying && (
        <Dialog
          title={tr('Delete encrypted vault')}
          onClose={() => setDestroying(false)}
          footer={
            <>
              <Button onClick={() => setDestroying(false)}>{tr('Keep the vault')}</Button>
              <Button
                tone="danger"
                busy={busy}
                disabled={typed !== tr('DELETE VAULT')}
                onClick={() => void run(api.destroyVault, tr('Encrypted vault deleted')).then(() => setDestroying(false))}
              >
                {tr('Delete permanently')}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Notice tone="bad" title={tr('The password cannot be recovered')}>
              {tr('Deleting the vault removes every private key and API key saved on this computer. Do this only if you have a copy of your private keys somewhere else.')}
            </Notice>
            <Field label={tr('Type DELETE VAULT to confirm')}>
              {(id) => <TextInput id={id} value={typed} onChange={(e) => setTyped(e.target.value)} />}
            </Field>
          </div>
        </Dialog>
      )}
    </main>
  );
}
