/**
 * Demo mode: runs the app against a simulated EVM chain on this computer.
 * It does not connect to any real network and uses no real money. Data lives in data-demo and is created again on every run.
 */

import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT_DIR } from '../server/config.ts';
import type { AppState } from '../shared/types.ts';
import { newWallet, newWallets, until } from '../test/helpers/rig.ts';
import { BNB, TestChain } from '../test/helpers/testchain.ts';

const dataDir = join(ROOT_DIR, 'data-demo');
rmSync(dataDir, { recursive: true, force: true });
mkdirSync(dataDir);

console.log('Starting the simulated chain…');
const chain = await TestChain.start();
const usd = await chain.deploy('TestToken', ['Demo USD', 'DUSD', 18]);
const cake = await chain.deploy('TestToken', ['Demo Cake', 'DCAKE', 18]);
const fee = await chain.deploy('FeeToken');
const late = await chain.deploy('LateRevertToken');
const spam = await chain.deploy('TestToken', ['Visit demo-claim.xyz to claim', 'SPAM', 18]);

const wallets = newWallets(12);
const master = newWallet();
const destination = newWallet();
await chain.setBalance(master.address, BNB);

// Uneven balances to cover every case: short of gas, already has gas, has no tokens.
await Promise.all(
  wallets.map(async (w, i) => {
    if (i % 3 === 0) await chain.setBalance(w.address, BNB / BigInt(randomInt(50, 400)));
  }),
);
for (const [i, w] of wallets.entries()) {
  if (i !== 11) await chain.mint(usd, w.address, (BigInt(randomInt(1_000, 900_000)) * BNB) / 1000n);
  if (i % 2 === 0) await chain.mint(cake, w.address, (BigInt(randomInt(100, 90_000)) * BNB) / 1000n);
  if (i < 3) await chain.mint(fee, w.address, BigInt(randomInt(10, 500)) * 10n ** 9n);
  if (i < 2) await chain.mint(late, w.address, 50n * BNB);
  await chain.mint(spam, w.address, 1_000_000n * BNB);
}

// Switch to one block per second only after loading the data, so each step is visible as on a real network.
await chain.automine(false);
await chain.rpc('evm_setIntervalMining', [1]);

writeFileSync(
  join(dataDir, 'source-wallets-demo.txt'),
  ['# TEST private keys, they only have a value on the simulated chain', ...wallets.map((w) => w.hex)].join('\r\n'),
);
writeFileSync(join(dataDir, 'master-gas-wallet-demo.txt'), master.hex);

const server = spawn(process.execPath, ['server/index.ts'], {
  cwd: ROOT_DIR,
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, LOCAL_RPC_URL: chain.url, DATA_DIR: dataDir, PORT: process.env['DEMO_PORT'] ?? '3100' },
});

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  server.kill();
  await chain.stop();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  process.exit(0);
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
// Windows reports SIGHUP when the window is closed with the X button.
process.on('SIGHUP', () => void stop());
server.once('exit', () => void stop());

let url = '';
await until(() => {
  try {
    ({ url } = JSON.parse(readFileSync(join(dataDir, 'runtime.json'), 'utf8')) as { url: string });
    return true;
  } catch {
    return false;
  }
}, 'the app to start', 20_000);

const { csrfToken } = (await (await fetch(`${url}/api/session`)).json()) as { csrfToken: string };
const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const res = await fetch(url + path, {
    method,
    headers: { 'x-bmw-token': csrfToken, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${path}: ${await res.text()}`);
  return (await res.json()) as T;
};
await call('POST', '/api/networks/select', { chainId: 31337 });
const { settings } = await call<AppState>('GET', '/api/state');
await call('PUT', '/api/settings', {
  ...settings,
  batch: { ...settings.batch, confirmations: 1 },
});
for (const address of [usd, cake, fee, late, spam]) await call('POST', '/api/tokens', { address });

console.log(`
DEMO MODE (simulated chain, no real money)

  Open in a browser:     ${url}
  Source wallet file:    ${join(dataDir, 'source-wallets-demo.txt')}
  Master Gas Wallet:     ${join(dataDir, 'master-gas-wallet-demo.txt')}
  Suggested destination: ${destination.address}

  Press Ctrl+C to stop. The demo data will be deleted.
`);
writeFileSync(join(dataDir, 'ready'), '');
