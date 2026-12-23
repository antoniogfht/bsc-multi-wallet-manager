export const join = (...parts: string[]): string => parts.filter(Boolean).join('/');
export const dirname = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
