import { Eye, EyeOff, FileUp } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ImportResult } from '../../../shared/types.ts';
import { api } from '../lib/api.ts';
import { useAction, useReadyState } from '../lib/hooks.ts';
import { say, tr } from '../lib/i18n.ts';
import { toast } from '../lib/toast.ts';
import { Button, Dialog, Field, Notice } from './ui.tsx';

const MAX_FILE = 1_000_000;

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const { vault, network } = useReadyState();
  const { busy, run } = useAction();
  const [text, setText] = useState('');
  const [visible, setVisible] = useState(false);
  const [check, setCheck] = useState<ImportResult | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const change = (value: string): void => {
    setText(value);
    setCheck(null);
  };
  const close = (): void => {
    // Do not leave private keys in React state after the dialog closes.
    setText('');
    onClose();
  };
  const ready = check ? check.added.length + check.reattached.length : 0;

  return (
    <Dialog
      title="Import private key"
      wide
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{tr('Close')}</Button>
          {check && ready > 0 ? (
            <Button
              tone="primary"
              busy={busy}
              onClick={() =>
                void run(() => api.importWallets(text, false), (r) => tr('Imported {0} {0|wallet|wallets}', r.added.length + r.reattached.length)).then((r) => {
                  if (r) close();
                })
              }
            >
              {tr('Import {0} {0|wallet|wallets}', ready)}
            </Button>
          ) : (
            <Button
              tone="primary"
              busy={busy}
              disabled={text.trim() === ''}
              onClick={() => void run(() => api.importWallets(text, true)).then((r) => setCheck(r ?? null))}
            >
              {tr('Check')}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <Field
          label={tr('Private key list')}
          hint={tr('One key per line (64 hex characters, with or without 0x). A CSV may also have label and address columns. Seed phrases are not accepted.')}
        >
          {(id) => (
            <textarea
              id={id}
              rows={9}
              value={text}
              onChange={(e) => change(e.target.value)}
              // Spell check is off: Chrome's enhanced version sends the field content to Google.
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              data-gramm="false"
              className={`field resize-y font-mono text-[13px] ${visible ? '' : 'masked'}`}
            />
          )}
        </Field>
        <div className="flex gap-2">
          <Button icon={FileUp} onClick={() => file.current?.click()}>
            {tr('Choose TXT / CSV file')}
          </Button>
          <Button icon={visible ? EyeOff : Eye} tone="ghost" onClick={() => setVisible(!visible)}>
            {visible ? tr('Hide content') : tr('Show content')}
          </Button>
          <input
            ref={file}
            type="file"
            accept=".txt,.csv,text/plain,text/csv"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = '';
              if (!picked) return;
              if (picked.size > MAX_FILE) toast.bad(tr('The file is too large (1 MB at most)'));
              else void picked.text().then(change);
            }}
          />
        </div>

        {check && (
          <div className="space-y-3">
            {ready > 0 && (
              <Notice tone="good" title={tr('{0} valid {0|wallet|wallets}', ready)}>
                {check.reattached.length > 0 && `${tr('{0} of them {0|is|are} already in the list and will get {0|its key|their keys} back.', check.reattached.length)} `}
                {tr('Compare the addresses below with your own wallets before importing.')}
              </Notice>
            )}
            {check.duplicates.length > 0 && <Notice tone="info">{tr('Skipped {0} duplicate {0|key|keys}.', check.duplicates.length)}</Notice>}
            {check.errors.length > 0 && (
              <Notice tone="warn" title={tr('{0} {0|line|lines} could not be imported', check.errors.length)}>
                <ul className="max-h-40 overflow-auto">
                  {check.errors.map((e) => (
                    <li key={e.line}>
                      {tr('Line {0}', e.line)}: {say(e.message)}
                    </li>
                  ))}
                </ul>
              </Notice>
            )}
            {ready > 0 && (
              <ol className="max-h-52 list-decimal overflow-auto rounded-md border border-line bg-canvas py-2 pr-3 pl-12 font-mono text-[13px]">
                {[...check.added, ...check.reattached].map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ol>
            )}
          </div>
        )}

        <p className="text-[13px] text-faint">
          {vault.encrypted
            ? tr('The keys will be encrypted with your vault password and saved on this computer.')
            : tr('The keys stay in memory only and are gone when the app closes. To save them, create an encrypted vault in Settings.')}
          {!network.isTest && ` ${tr('Private keys never leave this computer. Wallet addresses are sent to the RPC and to the enabled data providers to read balances and tokens.')}`}
        </p>
      </div>
    </Dialog>
  );
}
