export interface Toast {
  id: number;
  tone: 'good' | 'bad';
  text: string;
}

let items: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit(next: Toast[]): void {
  items = next;
  listeners.forEach((l) => l());
}

function push(tone: Toast['tone'], text: string): void {
  const id = nextId++;
  emit([...items.slice(-3), { id, tone, text }]);
  setTimeout(() => dismissToast(id), tone === 'bad' ? 9000 : 4000);
}

export const dismissToast = (id: number): void => emit(items.filter((t) => t.id !== id));
export const toast = {
  good: (text: string): void => push('good', text),
  bad: (text: string): void => push('bad', text),
};
export const toastStore = {
  get: (): Toast[] => items,
  subscribe: (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
