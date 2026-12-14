/** START.bat must rebuild the interface exactly when its source changed. An old page on a new server is a security risk. */

import { mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ROOT_DIR } from '../../server/config.ts';

interface StartHelpers {
  interfaceIsCurrent(root: string): boolean;
  recordInterfaceBuild(root: string): void;
}
const start = (await import(pathToFileURL(join(ROOT_DIR, 'scripts', 'common.mjs')).href)) as StartHelpers;

describe('interface build check of START.bat', () => {
  let root: string;
  const write = (path: string, text: string, date?: Date): void => {
    writeFileSync(join(root, path), text);
    if (date) utimesSync(join(root, path), date, date);
  };
  const build = (): void => {
    mkdirSync(join(root, 'dist', 'web'), { recursive: true });
    write('dist/web/index.html', '<html></html>');
    start.recordInterfaceBuild(root);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'bmw-start-'));
    mkdirSync(join(root, 'web', 'src'), { recursive: true });
    mkdirSync(join(root, 'shared'));
    write('web/src/App.tsx', 'version 1');
    write('shared/types.ts', 'types');
    write('vite.config.ts', 'config');
    write('package-lock.json', '{}');
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('a fresh copy has to be built, and after that nothing is left to do', () => {
    expect(start.interfaceIsCurrent(root)).toBe(false);
    build();
    expect(start.interfaceIsCurrent(root)).toBe(true);
  });

  it('notices an update whose files carry an older date than the last build, as files from a ZIP do', () => {
    build();
    write('web/src/App.tsx', 'version 2', new Date('2020-01-01'));
    expect(start.interfaceIsCurrent(root)).toBe(false);
  });

  it('notices a removed, a renamed and a swapped file', () => {
    build();
    renameSync(join(root, 'web/src/App.tsx'), join(root, 'web/src/Main.tsx'));
    expect(start.interfaceIsCurrent(root)).toBe(false);
    build();
    rmSync(join(root, 'shared/types.ts'));
    expect(start.interfaceIsCurrent(root)).toBe(false);
    write('shared/a.ts', 'first');
    write('shared/b.ts', 'second');
    build();
    write('shared/a.ts', 'second');
    write('shared/b.ts', 'first');
    expect(start.interfaceIsCurrent(root)).toBe(false);
  });

  it('does not rebuild when only the dates changed', () => {
    build();
    write('web/src/App.tsx', 'version 1', new Date(Date.now() + 60_000));
    expect(start.interfaceIsCurrent(root)).toBe(true);
  });

  it('does not trust a build that START.bat did not record, or that is incomplete', () => {
    build();
    // "vite build" empties the folder first, so a build from another command leaves no record.
    rmSync(join(root, 'dist'), { recursive: true });
    mkdirSync(join(root, 'dist', 'web'), { recursive: true });
    write('dist/web/index.html', '<html></html>');
    expect(start.interfaceIsCurrent(root)).toBe(false);
    build();
    rmSync(join(root, 'dist/web/index.html'));
    expect(start.interfaceIsCurrent(root)).toBe(false);
  });
});
