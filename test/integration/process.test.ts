/** Runs the real process like START.bat does: start, sudden kill in the middle of a batch, reopen and resume. */

import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Address, AppState, Job } from '../../shared/types.ts';
import { ROOT_DIR } from '../../server/config.ts';
import { newWallet, newWallets, until } from '../helpers/rig.ts';
import { BNB, freePort, TestChain } from '../helpers/testchain.ts';

const PASSWORD = 'password-used-only-in-tests';

interface Runtime {
  pid: number;
  url: string;
  shutdownToken: string;
}

class RealApp {
  readonly dataDir = mkdtempSync(join(tmpdir(), 'bmw-proc-'));
  readonly #rpcUrl: string;
  #child: ChildProcess | null = null;
  #token = '';
  output = '';
  runtime: Runtime | null = null;

  constructor(rpcUrl: string) {
    this.#rpcUrl = rpcUrl;
  }

  async start(): Promise<void> {
    rmSync(this.#runtimeFile, { force: true });
    const child = spawn(process.execPath, ['server/index.ts'], {
      cwd: ROOT_DIR,
      env: { ...process.env, LOCAL_RPC_URL: this.#rpcUrl, DATA_DIR: this.dataDir, PORT: String(await freePort()) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (d: Buffer) => (this.output += d.toString()));
    child.stderr.on('data', (d: Buffer) => (this.output += d.toString()));
    this.#child = child;
    await until(() => existsSync(this.#runtimeFile) && readFileSync(this.#runtimeFile, 'utf8').endsWith('}'), 'the process to start');
    this.runtime = JSON.parse(readFileSync(this.#runtimeFile, 'utf8')) as Runtime;
    const res = await fetch(`${this.runtime.url}/api/session`);
    this.#token = ((await res.json()) as { csrfToken: string }).csrfToken;
  }

  get #runtimeFile(): string {
    return join(this.dataDir, 'runtime.json');
  }

  /** The same as End Task on Windows: the process gets no chance to clean up. */
  async killHard(): Promise<void> {
    const child = this.#child as ChildProcess;
    const gone = once(child, 'exit');
    child.kill('SIGKILL');
    await gone;
  }

  async exited(): Promise<number | null> {
    const child = this.#child as ChildProcess;
    if (child.exitCode === null) await once(child, 'exit');
    return child.exitCode;
  }

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.runtime?.url}${path}`, {
      method,
      headers: { 'x-bmw-token': this.#token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await res.json()) as T;
    if (!res.ok) throw new Error(`${path}: ${JSON.stringify(json)}`);
    return json;
  }

  job = (id: string): Promise<Job> => this.call<Job>('GET', `/api/jobs/${id}`);

  dispose(): void {
    if (this.#child?.exitCode === null) this.#child.kill('SIGKILL');
    rmSync(this.dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

describe('real process', () => {
  let chain: TestChain;
  let app: RealApp;
  let token: Address;

  beforeAll(async () => {
    chain = await TestChain.start();
    token = await chain.deploy('TestToken', ['Test USD', 'TUSD', 18]);
    app = new RealApp(chain.url);
  });
  afterAll(async () => {
    app.dispose();
    await chain.stop();
  });

  it('kill the process in the middle of a batch, reopen and resume without duplicates', async () => {
    const wallets = newWallets(8);
    const master = newWallet();
    const destination = newWallet();
    await chain.setBalance(master.address, BNB);
    for (const w of wallets) await chain.mint(token, w.address, 100n * BNB);

    await app.start();
    await app.call('POST', '/api/networks/select', { chainId: 31337 });
    const { settings } = await app.call<AppState>('GET', '/api/state');
    await app.call('PUT', '/api/settings', {
      ...settings,
      gas: { ...settings.gas, priceMultiplierPct: 100 },
      batch: { ...settings.batch, confirmations: 1 },
    });
    await app.call('POST', '/api/wallets/import', { text: wallets.map((w) => w.hex).join('\n'), dryRun: false });
    await app.call('POST', '/api/master', { privateKey: master.hex });
    await app.call('POST', '/api/vault/enable', { password: PASSWORD });

    const draft = await app.call<Job>('POST', '/api/jobs/transfer', {
      token,
      sources: wallets.map((w) => w.address),
      destination: destination.address,
      mode: 'max',
      fixedAmount: null,
      minBalance: null,
      autoFund: true,
      autoSweep: true,
      concurrency: 3,
    });
    expect(draft.totals.eligible).toBe(8);

    // One block per second: some transactions are certainly in flight when the process is killed.
    await chain.automine(false);
    await chain.rpc('evm_setIntervalMining', [1]);
    await app.call('POST', `/api/jobs/${draft.id}/execute`, { confirmDestination: destination.address.slice(-6) });
    await until(async () => (await app.job(draft.id)).totals.completed >= 2, '2 finished wallets', 30_000);
    const before = await app.job(draft.id);
    expect(before.status).toBe('running');
    await app.killHard();

    await app.start();
    let state = await app.call<AppState>('GET', '/api/state');
    expect(state.vault.locked).toBe(true);
    expect(state.interruptedJobIds).toEqual([draft.id]);
    await expect(app.call('POST', `/api/jobs/${draft.id}/resume`, {})).rejects.toThrow();

    await app.call('POST', '/api/vault/unlock', { password: PASSWORD });
    await app.call('POST', `/api/jobs/${draft.id}/resume`, {});
    await until(async () => (await app.job(draft.id)).status === 'completed', 'the rest of the batch', 60_000);

    const after = await app.job(draft.id);
    expect(after.totals.completed).toBe(8);
    expect(await chain.tokenBalance(token, destination.address)).toBe(800n * BNB);
    for (const w of wallets) {
      expect(await chain.balance(w.address)).toBe(0n);
      // Exactly one token transfer and one sweep: no extra transactions.
      expect(await chain.txCount(w.address)).toBe(2);
    }
    expect(await chain.txCount(master.address)).toBe(8);
    // BNB of the whole system: the Master Gas Wallet lost exactly the recorded gas fees.
    expect(await chain.balance(master.address)).toBe(BNB - BigInt(after.actualGasFee));

    state = await app.call<AppState>('GET', '/api/state');
    expect(state.activeJobId).toBeNull();
  }, 120_000);

  it('writes no private key or password to disk or to the log', async () => {
    const wallet = newWallet();
    await app.call('POST', '/api/wallets/import', { text: wallet.hex, dryRun: false });
    const needles = [wallet.hex.slice(2), PASSWORD];
    for (const file of readdirSync(app.dataDir)) {
      const bytes = readFileSync(join(app.dataDir, file));
      for (const n of needles) expect(bytes.includes(n), file).toBe(false);
      expect(bytes.includes(Buffer.from(wallet.hex.slice(2), 'hex')), file).toBe(false);
    }
    for (const n of needles) expect(app.output).not.toContain(n);
  });

  it('does not let two copies of the app share one data folder', async () => {
    const second = spawn(process.execPath, ['server/index.ts'], {
      cwd: ROOT_DIR,
      env: { ...process.env, LOCAL_RPC_URL: chain.url, DATA_DIR: app.dataDir, PORT: String(await freePort()) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    second.stdout.on('data', (d: Buffer) => (output += d.toString()));
    second.stderr.on('data', (d: Buffer) => (output += d.toString()));
    const [code] = (await once(second, 'exit')) as [number];
    expect(code).toBe(1);
    expect(output).toContain('Another copy of the app is using');
    expect((await app.call<AppState>('GET', '/api/state')).version).toBeTruthy();
  });

  it('shuts down cleanly with the STOP.bat token, and only with that token', async () => {
    const { url, shutdownToken } = app.runtime as Runtime;
    const denied = await fetch(`${url}/api/shutdown`, { method: 'POST', headers: { 'x-bmw-shutdown': 'wrong' } });
    expect(denied.status).toBe(403);
    const ok = await fetch(`${url}/api/shutdown`, { method: 'POST', headers: { 'x-bmw-shutdown': shutdownToken } });
    expect(ok.status).toBe(200);
    expect(await app.exited()).toBe(0);
    expect(existsSync(join(app.dataDir, 'runtime.json'))).toBe(false);
  });
});
