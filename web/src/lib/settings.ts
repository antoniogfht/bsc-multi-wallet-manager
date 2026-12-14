import { useState } from 'react';
import type { Settings } from '../../../shared/types.ts';
import { api } from './api.ts';
import { useAction, useReadyState } from './hooks.ts';
import { tr } from './i18n.ts';

type Section = Exclude<keyof Settings, 'activeChainId'>;

/** Draft of one settings group. Saving overwrites that group only and keeps the others. */
export function useSection<K extends Section>(key: K): {
  draft: Settings[K];
  patch: (p: Partial<Settings[K]>) => void;
  save: () => void;
  dirty: boolean;
  busy: boolean;
} {
  const { settings } = useReadyState();
  const { busy, run } = useAction();
  const [draft, setDraft] = useState<Settings[K]>(settings[key]);
  return {
    draft,
    patch: (p) => setDraft((d) => ({ ...d, ...p })),
    save: () => void run(() => api.saveSettings({ ...settings, [key]: draft }), tr('Settings saved')),
    dirty: JSON.stringify(draft) !== JSON.stringify(settings[key]),
    busy,
  };
}
