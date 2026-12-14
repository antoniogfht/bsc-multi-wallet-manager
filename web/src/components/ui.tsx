import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Info,
  Loader2,
  X,
  XCircle,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';
import { shortAddress } from '../lib/format.ts';
import { tr } from '../lib/i18n.ts';
import { dismissToast, toast, toastStore } from '../lib/toast.ts';

export const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ');

// ---------- Buttons ----------

type ButtonTone = 'primary' | 'plain' | 'ghost' | 'danger';
const BUTTON: Record<ButtonTone, string> = {
  primary: 'bg-accent text-accent-ink font-semibold hover:bg-accent-strong',
  plain: 'border border-line-strong bg-raised hover:border-faint',
  ghost: 'text-dim hover:bg-raised hover:text-ink',
  danger: 'border border-bad/60 text-bad hover:bg-bad/10',
};

export function Button({
  tone = 'plain',
  icon: Icon,
  busy,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: ButtonTone; icon?: LucideIcon; busy?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-[7px] whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-45',
        BUTTON[tone],
        className,
      )}
    >
      {busy ? <Loader2 size={15} className="animate-spin" /> : Icon ? <Icon size={15} /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  icon: Icon,
  label,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) {
  return (
    <button
      type="button"
      {...rest}
      aria-label={label}
      title={label}
      className={cx('inline-flex size-7 items-center justify-center rounded text-faint hover:bg-raised hover:text-ink disabled:opacity-40', className)}
    >
      <Icon size={15} />
    </button>
  );
}

// ---------- Layout ----------

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-xl font-semibold">{title}</h1>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </header>
  );
}

export function Panel({
  title,
  actions,
  children,
  className,
  flush,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section className={cx('rounded-lg border border-line bg-surface', className)}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="font-semibold">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </div>
      )}
      <div className={flush ? '' : 'p-4'}>{children}</div>
    </section>
  );
}

export function TableFrame({ children, max = true }: { children: ReactNode; max?: boolean }) {
  return <div className={cx('overflow-auto', max && 'max-h-[62vh]')}>{children}</div>;
}

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <Icon size={26} className="text-faint" />
      <p className="font-semibold">{title}</p>
      {children && <div className="max-w-md text-dim">{children}</div>}
    </div>
  );
}

export function Loading() {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-dim">
      <Loader2 size={16} className="animate-spin" />{' '}{tr('Loading')}
    </div>
  );
}

// ---------- Status ----------

export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'mute';
const TONE_TEXT: Record<Tone, string> = {
  good: 'text-good',
  warn: 'text-warn',
  bad: 'text-bad',
  info: 'text-info',
  mute: 'text-faint',
};
const TONE_BOX: Record<Tone, string> = {
  good: 'border-good/40 bg-good/8',
  warn: 'border-warn/45 bg-warn/8',
  bad: 'border-bad/45 bg-bad/8',
  info: 'border-info/40 bg-info/8',
  mute: 'border-line bg-raised',
};
const TONE_ICON: Record<Tone, LucideIcon> = {
  good: CheckCircle2,
  warn: AlertTriangle,
  bad: XCircle,
  info: Info,
  mute: Info,
};

export function Status({ tone, icon, spin, children }: { tone: Tone; icon?: LucideIcon; spin?: boolean; children: ReactNode }) {
  const Icon = icon ?? TONE_ICON[tone];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <Icon size={14} className={cx(TONE_TEXT[tone], spin && 'animate-spin', 'shrink-0')} />
      <span className={tone === 'mute' ? 'text-dim' : ''}>{children}</span>
    </span>
  );
}

export function Notice({ tone, title, children, actions }: { tone: Tone; title?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  const Icon = TONE_ICON[tone];
  return (
    <div className={cx('flex items-start gap-3 rounded-md border px-3.5 py-3', TONE_BOX[tone])} role={tone === 'bad' ? 'alert' : undefined}>
      <Icon size={17} className={cx(TONE_TEXT[tone], 'mt-0.5 shrink-0')} />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cx(title ? 'mt-0.5 text-dim' : '')}>{children}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Tag({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span title={title} className="rounded border border-line-strong px-1.5 py-px text-xs whitespace-nowrap text-dim">
      {children}
    </span>
  );
}

export function ProgressBar({ value, total, label }: { value: number; total: number; label: string }) {
  const pct = total > 0 ? Math.min(100, (value / total) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={value}
      className="h-1.5 overflow-hidden rounded-full bg-line"
    >
      <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${pct}%` }} />
    </div>
  );
}

// ---------- Addresses ----------

export async function copyText(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.good(tr('Copied {0}', what));
  } catch {
    toast.bad(tr('The browser does not allow copying'));
  }
}

export function AddressText({ value, full }: { value: string; full?: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cx('font-mono text-[13px]', full ? 'break-all' : 'whitespace-nowrap')} title={value}>
        {full ? value : shortAddress(value)}
      </span>
      <IconButton
        icon={copied ? Check : Copy}
        label={tr('Copy address')}
        className="size-6"
        onClick={(e) => {
          e.stopPropagation();
          void navigator.clipboard.writeText(value).then(() => setCopied(true));
        }}
      />
    </span>
  );
}

// ---------- Form ----------

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-medium">
        {label}
      </label>
      {children(id)}
      {error ? <p className="mt-1 text-bad">{error}</p> : hint ? <p className="mt-1 text-[13px] text-faint">{hint}</p> : null}
    </div>
  );
}

export function TextInput({ mono, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  return (
    <input
      type="text"
      autoComplete="off"
      spellCheck={false}
      {...rest}
      className={cx('field', mono && 'font-mono text-[13px]', className)}
    />
  );
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={cx('flex items-start gap-2.5', disabled && 'opacity-50')}>
      <input type="checkbox" className="mt-[3px] shrink-0" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <span className="mt-0.5 block text-[13px] text-faint">{hint}</span>}
      </span>
    </label>
  );
}

/**
 * Field for private keys and API keys. Deliberately NOT type="password": Chrome would offer to save the
 * content in its password manager and then sync it to the Google account.
 */
export function SecretInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <TextInput {...rest} mono autoCorrect="off" autoCapitalize="off" data-gramm="false" className={cx('masked', className)} />;
}

/** Number field. Empty gives NaN, and the server refuses it with the field name. */
export function NumberField({ label, hint, value, onChange, min, max, unit }: { label: string; hint?: string; value: number; onChange: (v: number) => void; min: number; max: number; unit?: string }) {
  return (
    <Field label={unit ? `${label} (${unit})` : label} hint={hint} error={value >= min && value <= max ? null : tr('Enter a number from {0} to {1}', min, max)}>
      {(id) => (
        <TextInput
          id={id}
          type="number"
          min={min}
          max={max}
          value={Number.isNaN(value) ? '' : value}
          onChange={(e) => onChange(e.target.valueAsNumber)}
        />
      )}
    </Field>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-md border border-line-strong p-0.5">
      {options.map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={cx('rounded px-3 py-1', value === id ? 'bg-raised font-semibold' : 'text-dim hover:text-ink')}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// ---------- Dialog ----------

export function Dialog({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    // showModal focuses the Close button. Move the focus to the first input so the user can type right away.
    d?.querySelector<HTMLElement>('input:not([type=checkbox]), textarea')?.focus();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={cx('m-auto max-h-[90vh] w-[calc(100vw-32px)] overflow-hidden rounded-lg border border-line-strong bg-surface p-0', wide ? 'max-w-3xl' : 'max-w-lg')}
    >
      <div className="flex max-h-[90vh] flex-col">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          <IconButton icon={X} label={tr('Close')} onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3.5">{footer}</div>}
      </div>
    </dialog>
  );
}

// ---------- Paging ----------

export function usePages<T>(rows: T[], size = 50): { page: T[]; pager: ReactNode } {
  const [index, setIndex] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(index, pages - 1);
  return {
    page: rows.slice(current * size, (current + 1) * size),
    pager: <Pager index={current} size={size} total={rows.length} onChange={setIndex} />,
  };
}

export function Pager({ index, size, total, onChange }: { index: number; size: number; total: number; onChange: (i: number) => void }) {
  if (total <= size) return null;
  const last = Math.ceil(total / size) - 1;
  return (
    <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-2 text-dim">
      <span className="num">
        {index * size + 1}–{Math.min((index + 1) * size, total)} / {total}
      </span>
      <IconButton icon={ChevronLeft} label={tr('Previous page')} disabled={index === 0} onClick={() => onChange(index - 1)} />
      <IconButton icon={ChevronRight} label={tr('Next page')} disabled={index >= last} onClick={() => onChange(index + 1)} />
    </div>
  );
}

// ---------- Toasts ----------

export function Toaster() {
  const items = useSyncExternalStore(toastStore.subscribe, toastStore.get);
  const ref = useRef<HTMLDivElement>(null);
  // Modal dialogs live in the top layer: a popover keeps the toast above them.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (items.length > 0) el.showPopover();
  }, [items]);
  return (
    <div
      ref={ref}
      popover="manual"
      aria-live="polite"
      className="fixed inset-auto right-4 bottom-4 m-0 w-96 max-w-[calc(100vw-32px)] flex-col gap-2 border-0 bg-transparent p-0 text-ink open:flex"
    >
      {items.map((t) => (
        <div key={t.id} className="flex items-start gap-2.5 rounded-md border border-line-strong bg-raised px-3.5 py-3 shadow-lg shadow-black/40">
          {t.tone === 'good' ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-good" /> : <XCircle size={16} className="mt-0.5 shrink-0 text-bad" />}
          <p className="min-w-0 flex-1 break-words">{t.text}</p>
          <IconButton icon={X} label={tr('Dismiss notification')} className="size-5" onClick={() => dismissToast(t.id)} />
        </div>
      ))}
    </div>
  );
}
