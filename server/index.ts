import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { APP_VERSION } from '../shared/constants.ts';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { errorMessage } from './core/errors.ts';
import { log } from './core/logger.ts';
import { Services } from './services.ts';

/** Binding 127.0.0.1 can succeed even when another app holds [::]:port, so try to connect to both. */
function portInUse(port: number): Promise<boolean> {
  const probe = (host: string): Promise<boolean> =>
    new Promise((resolve) => {
      const s = connect({ port, host });
      const done = (used: boolean): void => {
        s.destroy();
        resolve(used);
      };
      s.setTimeout(500, () => done(false));
      s.once('connect', () => done(true));
      s.once('error', () => done(false));
    });
  return Promise.all([probe('127.0.0.1'), probe('::1')]).then((r) => r.some(Boolean));
}

async function main(): Promise<void> {
  const config = loadConfig();
  mkdirSync(config.dataDir, { recursive: true });
  const services = new Services(config);
  const shutdownToken = randomBytes(32).toString('base64url');
  const runtimeFile = join(config.dataDir, 'runtime.json');

  let closing = false;
  const shutdown = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    log.info('Closing the app: stopping new transactions and removing keys from memory');
    rmSync(runtimeFile, { force: true });
    await app.close();
    await services.close();
    process.exit(0);
  };

  const app = buildApp(services, { webDir: config.webDir, shutdownToken, onShutdown: () => void shutdown() });

  let port = config.port;
  for (let i = 0; ; i++, port++) {
    if (i >= 50) throw new Error('No free port was found');
    if (await portInUse(port)) continue;
    try {
      // Listen on loopback only: other computers on the LAN cannot connect.
      await app.listen({ port, host: '127.0.0.1' });
      break;
    } catch (err) {
      if (!['EADDRINUSE', 'EACCES'].includes((err as { code?: string }).code ?? '')) throw err;
    }
  }

  const url = `http://localhost:${port}`;
  writeFileSync(
    runtimeFile,
    JSON.stringify({ pid: process.pid, port, url, instance: services.instanceId, shutdownToken }),
    { mode: 0o600 },
  );
  services.startBackground();
  log.info(`EVM Multi-Wallet Manager v${APP_VERSION} is running at ${url.replace('http://', '')}`);

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

/** Do not let Node print the raw error: a library message may contain sensitive data. */
process.on('uncaughtException', (err) => {
  log.error(`The app stopped because of an unexpected error: ${err.stack ?? errorMessage(err)}`);
  process.exit(1);
});
process.on('unhandledRejection', (err) => log.error(`Unhandled promise rejection: ${errorMessage(err)}`));
main().catch((err: unknown) => {
  log.error(`Could not start: ${errorMessage(err)}`);
  process.exit(1);
});
