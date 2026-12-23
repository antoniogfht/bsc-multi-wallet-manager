/** HTTP layer: CSRF / DNS rebinding protection, mandatory confirmation, no key leaks. */

import type { FastifyInstance, InjectOptions } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../server/app.ts';
import type { Address, AppState, ImportResult, Job } from '../../shared/types.ts';
import { newWallet, newWallets, Rig } from '../helpers/rig.ts';
import { TestChain } from '../helpers/testchain.ts';

const USDT = 10n ** 18n;
const HOST = 'localhost:3000';
let chain: TestChain;
let usdt: Address;
let rig: Rig;
let app: FastifyInstance;
let shutdowns = 0;

beforeAll(async () => {
  chain = await TestChain.start();
  usdt = await chain.deploy('TestToken', ['Tether USD', 'USDT', 18]);
});
afterAll(() => chain.stop());
beforeEach(() => {
  rig = new Rig(chain);
  shutdowns = 0;
  app = buildApp(rig.services, { webDir: null, shutdownToken: 'tat-app', onShutdown: () => shutdowns++ });
});
afterEach(async () => {
  await app.close();
  await rig.dispose();
});

type Res = { status: number; body: unknown; text: string; headers: Record<string, unknown> };
async function call(method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, headers: Record<string, string> = {}): Promise<Res> {
  const options: InjectOptions = {
    method,
    url,
    headers: { host: HOST, origin: `http://${HOST}`, 'sec-fetch-site': 'same-origin', 'x-bmw-token': rig.services.csrfToken, ...headers },
    ...(payload ? { payload } : {}),
  };
  for (const [k, v] of Object.entries(options.headers ?? {})) if (v === '') delete (options.headers as Record<string, string>)[k];
  const r = await app.inject(options);
  let body: unknown = null;
  try {
    body = r.json();
  } catch {
    // The response is not JSON (CSV, XLSX).
  }
  return { status: r.statusCode, body, text: r.body, headers: r.headers };
}

describe('blocks access from other websites', () => {
  it.each([
    ['Foreign Host (DNS rebinding)', { host: 'evil.com', origin: '' }],
    ['Host that imitates localhost', { host: 'localhost.evil.com', origin: '' }],
    ['Foreign Origin', { origin: 'https://evil.com' }],
    ['Origin on localhost with another port', { origin: 'http://localhost:5555' }],
    ['Origin null (iframe sandbox)', { origin: 'null' }],
    ['Sec-Fetch-Site cross-site', { 'sec-fetch-site': 'cross-site', origin: '' }],
    ['Sec-Fetch-Site same-site (another app on localhost)', { 'sec-fetch-site': 'same-site', origin: '' }],
    ['Missing token', { 'x-bmw-token': '' }],
    ['Wrong token', { 'x-bmw-token': 'x'.repeat(43) }],
  ])('%s', async (_name, headers) => {
    for (const [m, u] of [['GET', '/api/state'], ['GET', '/api/wallets'], ['POST', '/api/scan']] as const) {
      expect((await call(m, u, m === 'POST' ? { discover: false } : undefined, headers as Record<string, string>)).status).toBe(403);
    }
  });

  it('another page cannot read the session token', async () => {
    expect((await call('GET', '/api/session', undefined, { 'sec-fetch-site': 'cross-site', origin: '' })).status).toBe(403);
    expect((await call('GET', '/api/session', undefined, { origin: 'https://evil.com' })).status).toBe(403);
    const ok = await call('GET', '/api/session');
    expect(ok.status).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('sends a strict CSP and refuses to be framed', async () => {
    const { headers } = await call('GET', '/api/state');
    expect(headers['content-security-policy']).toContain("script-src 'self'");
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['cache-control']).toBe('no-store');
  });

  it('only the script with the token can stop the app', async () => {
    expect((await call('POST', '/api/shutdown')).status).toBe(403);
    expect((await call('POST', '/api/shutdown', undefined, { 'x-bmw-shutdown': 'wrong' })).status).toBe(403);
    expect((await call('POST', '/api/shutdown', undefined, { 'x-bmw-shutdown': 'tat-app' })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 120));
    expect(shutdowns).toBe(1);
  });
});

describe('the whole flow through the API', () => {
  it('import -> preview -> confirm -> run -> history, and no response contains a private key', async () => {
    const wallets = newWallets(2);
    const dest = newWallet();
    const responses: string[] = [];
    const api = async (...args: Parameters<typeof call>): Promise<Res> => {
      const r = await call(...args);
      responses.push(r.text);
      return r;
    };
    await chain.setBalance(rig.master.address, 10n ** 18n);
    for (const w of wallets) await chain.mint(usdt, w.address, 5n * USDT);

    const text = wallets.map((w) => w.hex).join('\n');
    const dry = (await api('POST', '/api/wallets/import', { text, dryRun: true })).body as ImportResult;
    expect(dry.added).toHaveLength(2);
    expect(rig.services.vault.size).toBe(0);
    await api('POST', '/api/wallets/import', { text, dryRun: false });
    const again = (await api('POST', '/api/wallets/import', { text, dryRun: false })).body as ImportResult;
    expect(again.duplicates).toHaveLength(2);
    expect((await api('POST', '/api/master', { privateKey: rig.master.hex })).status).toBe(200);
    expect((await api('POST', '/api/tokens', { address: usdt })).status).toBe(200);

    const body = {
      token: usdt,
      sources: wallets.map((w) => w.address),
      destination: dest.address,
      mode: 'max',
      fixedAmount: null,
      minBalance: null,
      autoFund: true,
      autoSweep: true,
      concurrency: 2,
    };
    const job = (await api('POST', '/api/jobs/transfer', body)).body as Job;
    expect(job.status).toBe('draft');

    // Without the right confirmation the server refuses, even if the interface is broken.
    for (const confirmDestination of ['', '000000', dest.address.slice(-5)]) {
      const r = await api('POST', `/api/jobs/${job.id}/execute`, { confirmDestination });
      expect(r.status).toBe(400);
    }
    expect(await chain.txCount(rig.master.address)).toBe(0);
    expect((await api('POST', `/api/jobs/${job.id}/execute`, { confirmDestination: dest.address.slice(-6) })).status).toBe(200);
    await rig.services.engine.idle();

    const done = (await api('GET', `/api/jobs/${job.id}`)).body as Job;
    expect(done.status).toBe('completed');
    expect(await chain.tokenBalance(usdt, dest.address)).toBe(10n * USDT);
    const txs = (await api('GET', '/api/txs?purpose=fund')).body as { total: number };
    expect(txs.total).toBe(2);
    expect(((await api('GET', `/api/txs?search=${dest.address.slice(0, 12)}`)).body as { total: number }).total).toBe(2);
    expect(((await api('GET', '/api/txs?search=%25')).body as { total: number }).total).toBe(0);

    await api('GET', '/api/state');
    await api('GET', '/api/wallets');
    await api('GET', '/api/portfolio');
    await api('GET', '/api/export/wallets.csv');
    await api('GET', '/api/export/transactions.csv');
    const all = responses.join('\n').toLowerCase();
    for (const w of [...wallets, rig.master]) expect(all).not.toContain(w.hex.slice(2));
  });

  it('collects BNB through the API: token "native", the destination must still be confirmed', async () => {
    const wallets = newWallets(2);
    const dest = newWallet();
    rig.importWallets(wallets);
    for (const w of wallets) await chain.setBalance(w.address, 10n ** 17n);
    const body = {
      token: 'native',
      sources: wallets.map((w) => w.address),
      destination: dest.address,
      mode: 'fixed',
      fixedAmount: '0.025',
      minBalance: null,
      autoFund: true,
      autoSweep: true,
      concurrency: 2,
    };
    const job = (await call('POST', '/api/jobs/transfer', body)).body as Job;
    // Funding and sweeping make no sense for BNB, so the server turns them off whatever the interface sends.
    expect(job).toMatchObject({ status: 'draft', kind: 'transfer', token: null, autoFund: false, autoSweep: false });
    expect(job.items.map((i) => i.amount)).toEqual(['25000000000000000', '25000000000000000']);
    expect((await call('POST', `/api/jobs/${job.id}/execute`, { confirmDestination: '000000' })).status).toBe(400);
    expect((await call('POST', `/api/jobs/${job.id}/execute`, { confirmDestination: dest.address.slice(-6) })).status).toBe(200);
    await rig.services.engine.idle();
    expect(await chain.balance(dest.address)).toBe(5n * 10n ** 16n);
    const csv = (await call('GET', '/api/export/transactions.csv')).text;
    expect(csv).toContain('Transfer BNB');
    expect(csv).not.toContain('Transfer token');
    // The Vietnamese version changes only column titles, transaction types and error sentences. Every number stays the same.
    expect(csv.split('\r\n')[0]).toContain('Time,Type,From,To,Token,Amount,Gas fee (BNB),Status,Tx hash,Error');
    const vietnamese = (await call('GET', '/api/export/transactions.csv?lang=vi')).text;
    expect(vietnamese.split('\r\n')[0]).toContain('Thời gian,Loại,Từ ví,Đến ví,Token,Số lượng,Phí gas (BNB),Trạng thái,Tx hash,Lỗi');
    expect(vietnamese.split('\r\n').slice(1)).toEqual(csv.replaceAll('Transfer BNB', 'Chuyển BNB').split('\r\n').slice(1));
    expect((await call('GET', '/api/export/wallets.csv?lang=vi')).text).toContain('STT,Nhãn,Địa chỉ ví,BNB,Tổng USD,Số loại token,Cập nhật lúc');
    expect((await call('GET', '/api/export/wallets.csv')).text).toContain('No.,Label,Wallet address,BNB,Total USD,Token types,Updated at');
    expect((await call('GET', '/api/export/wallets.csv?lang=xx')).status).toBe(400);
    expect((await call('POST', '/api/jobs/transfer', { ...body, token: 'bnb' })).status).toBe(400);
  });

  it("never returns API keys or the user's own RPC URLs", async () => {
    await call('PUT', '/api/settings/api-key', { name: 'moralis', value: 'SECRET-MORALIS' });
    await call('PUT', '/api/settings/rpcs', { urls: [`${chain.url}/SECRET-RPC`] });
    const state = await call('GET', '/api/state');
    expect(state.text).not.toContain('SECRET-');
    expect((state.body as AppState).secrets).toMatchObject({
      indexers: { moralis: { configured: true, source: 'memory' } },
      customRpcCount: 1,
    });
  });

  it('refuses bad input without repeating its content', async () => {
    const secret = newWallet().hex;
    const r = await call('POST', '/api/wallets/label', { address: secret, label: 'x' });
    expect(r.status).toBe(400);
    expect(r.text).not.toContain(secret.slice(2, 20));
    // Settings of another network than the selected one, and settings that are not complete.
    expect((await call('PUT', '/api/settings', { activeChainId: 1 })).status).toBe(409);
    expect((await call('PUT', '/api/settings', { activeChainId: 31337 })).status).toBe(400);
    expect((await call('POST', '/api/networks/select', { chainId: 987654321 })).status).toBe(400);
    expect((await call('GET', '/api/jobs/not-a-uuid')).status).toBe(400);
    expect((await call('GET', '/api/export/..%2F..%2Fapp.db')).status).toBe(400);
  });

  it('the XLSX export can be downloaded', async () => {
    const r = await call('GET', '/api/export/portfolio.xlsx');
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toContain('portfolio.xlsx');
    expect(r.text).toContain('Token balances');
    expect((await call('GET', '/api/export/portfolio.xlsx?lang=vi')).text).toContain('So du token');
  });

  it('locks the wallets and manages the encrypted vault through the API', async () => {
    const w = newWallet();
    await call('POST', '/api/wallets/import', { text: w.hex, dryRun: false });
    expect((await call('POST', '/api/vault/enable', { password: 'ngan' })).status).toBe(400);
    expect((await call('POST', '/api/vault/enable', { password: 'test-Password-123' })).status).toBe(200);
    expect((await call('POST', '/api/vault/lock', { force: false })).status).toBe(200);
    expect(((await call('GET', '/api/state')).body as AppState).vault).toMatchObject({ locked: true, keysInMemory: 0 });
    expect((await call('POST', '/api/wallets/import', { text: newWallet().hex, dryRun: false })).status).toBe(423);
    expect((await call('POST', '/api/vault/unlock', { password: 'wrong-password-00' })).status).toBe(401);
    expect((await call('POST', '/api/vault/unlock', { password: 'test-Password-123' })).body).toEqual({ keys: 1 });
  });
});
