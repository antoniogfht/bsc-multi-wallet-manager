/**
 * Checks the web version in a real Chrome against a simulated chain on this computer. No real money: before it
 * switches to that chain, the app only reads the block number of BSC Mainnet.
 *
 * Imports wallets, runs a batch, kills the tab in the middle of a second batch, opens the page again and finishes it.
 * Then it reads the blockchain to see that every token arrived exactly once.
 */

import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { allowedServers, contentPolicy, WEB_CHAINS } from '../browser/networks.ts';
import { ROOT_DIR } from '../server/config.ts';
import type { Address, AppState, Job, Portfolio } from '../shared/types.ts';
import { newWallet, newWallets, until } from '../test/helpers/rig.ts';
import { BNB, TestChain } from '../test/helpers/testchain.ts';

const LIMIT_MS = 110_000;
const PASSWORD = 'a long test passphrase';
const shots = process.env['WEB_CHECK_SHOTS'] ?? null;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const temp = mkdtempSync(join(tmpdir(), 'bmw-web-'));
const cleanups: (() => unknown)[] = [];
let failures = 0;
/** For the report when a step fails. */
const last: { browser?: Browser; page?: Page } = {};
const started = Date.now();
function check(what: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${what}${ok || !detail ? '' : `: ${detail}`}`);
}

// ---------- Browser ----------

interface CdpMessage {
  id?: number;
  sessionId?: string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message: string };
}

function chromePath(): string {
  const candidates = [
    process.env['CHROME_PATH'],
    ...[process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], process.env['LOCALAPPDATA']].map(
      (d) => d && join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ),
  ];
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) throw new Error('Google Chrome was not found. Set CHROME_PATH.');
  return found;
}

class Browser {
  readonly #ws: WebSocket;
  readonly #waiting = new Map<number, { resolve: (r: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  #id = 0;
  /** Every request, console error and exception of all pages and workers. */
  readonly requests = new Set<string>();
  readonly problems: string[] = [];

  private constructor(ws: WebSocket) {
    this.#ws = ws;
    ws.onmessage = (e) => this.#receive(JSON.parse(String(e.data)) as CdpMessage);
  }

  static async launch(): Promise<Browser> {
    const dir = join(temp, 'chrome');
    const child: ChildProcess = spawn(
      chromePath(),
      ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--hide-scrollbars', 'about:blank'],
      { stdio: 'ignore' },
    );
    cleanups.push(() => child.kill());
    const file = join(dir, 'DevToolsActivePort');
    await until(() => existsSync(file) && readFileSync(file, 'utf8').includes('/devtools/'), 'Chrome to start');
    const [port, path] = readFileSync(file, 'utf8').trim().split('\n');
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    await new Promise((r) => (ws.onopen = r));
    return new Browser(ws);
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const id = ++this.#id;
      this.#waiting.set(id, { resolve, reject });
      this.#ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  #receive(m: CdpMessage): void {
    if (m.id !== undefined) {
      const w = this.#waiting.get(m.id);
      this.#waiting.delete(m.id);
      if (m.error) w?.reject(new Error(m.error.message));
      else w?.resolve(m.result ?? {});
      return;
    }
    const p = m.params ?? {};
    if (m.method === 'Target.attachedToTarget') {
      const session = p['sessionId'] as string;
      const type = (p['targetInfo'] as { type: string }).type;
      void this.#prepare(session, type).catch(() => undefined);
    } else if (m.method === 'Network.requestWillBeSent') {
      this.requests.add((p['request'] as { url: string }).url);
    } else if (m.method === 'Runtime.exceptionThrown') {
      this.problems.push(`exception ${JSON.stringify(p['exceptionDetails']).slice(0, 300)}`);
    } else if (m.method === 'Log.entryAdded') {
      const entry = p['entry'] as { level: string; text: string; url?: string };
      if (entry.level === 'error') this.problems.push(`${entry.text} ${entry.url ?? ''}`);
    }
  }

  async #prepare(session: string, type: string): Promise<void> {
    await Promise.all([
      this.send('Network.enable', {}, session),
      this.send('Runtime.enable', {}, session),
      ...(type === 'page' ? [this.send('Log.enable', {}, session)] : []),
      this.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, session),
    ]);
    await this.send('Runtime.runIfWaitingForDebugger', {}, session);
  }

  async open(url: string): Promise<Page> {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this, targetId as string, sessionId as string);
    last.page = page;
    await page.start(url);
    return page;
  }
}

/** Remembers the worker the page creates, so the checks can also talk to the same worker as the interface. */
const KEEP_WORKER = `
  const Real = window.Worker;
  window.Worker = class extends Real { constructor(...a) { super(...a); window.__worker = this; } };
  let n = 1e6;
  window.__call = (method, path, body) => new Promise((resolve, reject) => {
    const id = ++n;
    const on = (e) => {
      if (e.data.id !== id) return;
      window.__worker.removeEventListener('message', on);
      if (e.data.type === 'file') return resolve({ type: e.data.contentType, size: e.data.data.length, head: [...e.data.data.slice(0, 4)] });
      const value = JSON.parse(e.data.json);
      if (e.data.status === 200) resolve(value); else reject(new Error(path + ': ' + JSON.stringify(value)));
    };
    window.__worker.addEventListener('message', on);
    window.__worker.postMessage({ id, method, path, body: body === undefined ? null : JSON.stringify(body) });
  });`;

class Page {
  readonly #browser: Browser;
  readonly #target: string;
  readonly #session: string;

  constructor(browser: Browser, target: string, session: string) {
    this.#browser = browser;
    this.#target = target;
    this.#session = session;
  }

  send(method: string, params: object = {}): Promise<Record<string, unknown>> {
    return this.#browser.send(method, params, this.#session);
  }

  async start(url: string): Promise<void> {
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
    await this.send('Log.enable');
    await this.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    await this.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: KEEP_WORKER });
    await this.send('Page.navigate', { url });
  }

  async eval<T>(expression: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    const problem = r['exceptionDetails'] as { exception?: { description?: string }; text: string } | undefined;
    if (problem) throw new Error(problem.exception?.description ?? problem.text);
    return (r['result'] as { value: T }).value;
  }

  call<T>(method: string, path: string, body?: unknown): Promise<T> {
    return this.eval<T>(`window.__call(${JSON.stringify(method)}, ${JSON.stringify(path)}, ${JSON.stringify(body) ?? 'undefined'})`);
  }

  text(): Promise<string> {
    return this.eval<string>('document.body?.innerText ?? ""');
  }

  sees(text: string, timeoutMs = 10_000): Promise<void> {
    return until(async () => (await this.text()).includes(text), `the page to show "${text}"`, timeoutMs);
  }

  /** Clicks the last button with this text, which is the one of an open dialog. */
  async click(text: string): Promise<void> {
    const find = `[...document.querySelectorAll('button, a')].filter((b) => b.innerText.trim() === ${JSON.stringify(text)} && !b.disabled).at(-1)`;
    await until(() => this.eval<boolean>(`Boolean(${find})`), `the button "${text}"`);
    await this.eval(`${find}.click()`);
  }

  async type(selector: string, value: string): Promise<void> {
    const find = `[...document.querySelectorAll(${JSON.stringify(selector)})].at(-1)`;
    await until(() => this.eval<boolean>(`Boolean(${find})`), `the field ${selector}`);
    await this.eval(`${find}.focus()`);
    await this.send('Input.insertText', { text: value });
  }

  async shot(name: string): Promise<void> {
    if (!shots) return;
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shots, `${name}.png`), Buffer.from(data as string, 'base64'));
  }

  /** Ends the tab at once, like a crash: no page event runs. */
  async kill(): Promise<void> {
    void this.send('Page.crash').catch(() => undefined);
    await sleep(300);
    await this.#browser.send('Target.closeTarget', { targetId: this.#target }).catch(() => undefined);
  }
}

// ---------- Site ----------

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

async function serve(dir: string, policy: string): Promise<string> {
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const file = join(dir, path === '/' ? 'index.html' : path.slice(1));
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': policy });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  cleanups.push(() => server.close());
  return `http://localhost:${(server.address() as AddressInfo).port}/`;
}

async function main(): Promise<void> {
  const chain = await TestChain.start();
  cleanups.push(() => chain.stop());
  const site = join(temp, 'site');
  const build = spawnSync(process.execPath, [join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '-c', 'vite.web.config.ts', '--logLevel', 'warn'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: { ...process.env, BMW_LOCAL_RPC: chain.url, BMW_WEB_OUT: site },
  });
  if (build.status !== 0) throw new Error('The web version could not be built');
  const url = await serve(site, contentPolicy(allowedServers([31337, ...WEB_CHAINS], chain.url)));

  const token = await chain.deploy('TestToken', ['Demo USD', 'DUSD', 18]);
  const wallets = newWallets(8);
  const master = newWallet();
  await chain.setBalance(master.address, BNB);
  for (const [i, w] of wallets.entries()) await chain.mint(token, w.address, BigInt(i + 1) * BNB);
  await chain.automine(false);
  await chain.rpc('evm_setIntervalMining', [1]);

  const browser = await Browser.launch();
  last.browser = browser;
  let page = await browser.open(url);
  await page.sees('Dashboard');
  const first = await page.call<AppState>('GET', '/api/state');
  check('opens on BSC Mainnet, BSC Testnet is not offered', first.network.chainId === 56 && !first.networks.some((n) => n.chainId === 97));
  await page.call('PUT', '/api/settings', { ...first.settings, activeChainId: 31337, batch: { ...first.settings.batch, confirmations: 1, concurrency: 2 } });
  await page.call('POST', '/api/tokens', { address: token });

  console.log('Import and first batch, through the interface');
  await page.eval("location.hash = '#/wallets'");
  await page.click('Import wallets');
  await page.type('textarea', wallets.map((w) => w.hex).join('\n'));
  await page.click('Check');
  await page.sees('8 valid wallets');
  await page.shot('import');
  await page.click('Import 8 wallets');
  await until(async () => (await page.call<AppState>('GET', '/api/state')).dashboard.walletCount === 8, 'the import');
  await page.call('POST', '/api/master', { privateKey: master.hex });
  await until(async () => !(await page.call<AppState>('GET', '/api/state')).scan.running, 'the scan');
  await page.call('POST', '/api/scan', { discover: false });
  const holders = async (): Promise<Address[]> =>
    (await page.call<Portfolio>('GET', '/api/portfolio')).tokens.find((t) => t.address === token)?.holders.map((h) => h.wallet) ?? [];
  await until(async () => (await holders()).length === 8, 'all balances');
  await page.eval("location.hash = '#/portfolio'");
  await page.sees('DUSD');
  await page.shot('portfolio');

  const plan = (destination: Address, sources: Address[]): Promise<Job> =>
    page.call<Job>('POST', '/api/jobs/transfer', {
      token, sources, destination, mode: 'max', fixedAmount: null, minBalance: null, autoFund: true, autoSweep: true, concurrency: 2,
    });
  const finished = async (id: string, status = 'completed'): Promise<Job> => {
    await until(async () => (await page.call<Job>('GET', `/api/jobs/${id}`)).status === status, `the batch to be ${status}`, 60_000);
    return page.call<Job>('GET', `/api/jobs/${id}`);
  };

  const to1 = newWallet().address;
  const four = wallets.slice(0, 4);
  const job1 = await plan(to1, four.map((w) => w.address));
  await page.eval(`location.hash = '#/jobs/${job1.id}'`);
  await page.sees(to1.slice(-6));
  await page.shot('preview');
  await page.click('Continue with 4 wallets');
  await page.type('[role=dialog] input, dialog input', to1.slice(-6));
  await page.shot('confirm');
  await page.click('Transfer DUSD');
  await page.sees('Keep this tab open until the batch is done');
  await finished(job1.id);
  await sleep(1200);
  await page.shot('done');
  check('first batch: the destination received 1+2+3+4 tokens', (await chain.tokenBalance(token, to1)) === 10n * BNB);
  const left = await Promise.all(four.map((w) => chain.balance(w.address)));
  check('first batch: the leftover BNB went back', left.every((b) => b === 0n), left.join(' '));

  console.log('What is saved in the browser');
  const stored = (): Promise<string> =>
    page.eval<string>(`(async () => {
      let out = '';
      const walk = async (dir) => {
        for await (const h of dir.values()) {
          if (h.kind === 'directory') { await walk(h); continue; }
          for (const b of new Uint8Array(await (await h.getFile()).arrayBuffer())) out += b.toString(16).padStart(2, '0');
        }
      };
      await walk(await navigator.storage.getDirectory());
      return out + JSON.stringify(localStorage) + JSON.stringify(sessionStorage) + document.cookie;
    })()`);
  const keys = [...wallets, master].map((w) => w.hex.slice(2));
  const asText = keys.map((k) => Buffer.from(k).toString('hex'));
  const before = await stored();
  check('the database is in the private file system', before.length > 20_000, `${before.length}`);
  // The addresses are there, so the search below really looks at the saved data.
  check('the saved data contains the wallet addresses', wallets.every((w) => before.includes(Buffer.from(w.address).toString('hex'))));
  check('no private key is saved without a vault', ![...keys, ...asText].some((k) => before.includes(k)));
  const t = Date.now();
  await page.call('POST', '/api/vault/enable', { password: PASSWORD });
  console.log(`       vault created in ${Date.now() - t} ms`);
  const sealed = await stored();
  check('with a vault, only encrypted keys are saved', ![...keys, ...asText].some((k) => sealed.includes(k)) && !sealed.includes(Buffer.from(PASSWORD).toString('hex')));

  console.log('Second tab');
  const second = await browser.open(url);
  await second.sees('already open in another tab');
  await second.shot('second-tab');
  await second.kill();
  check('a second tab is refused, the first one keeps working', (await page.call<AppState>('GET', '/api/state')).dashboard.walletCount === 8);

  console.log('Tab killed in the middle of a batch');
  const to2 = newWallet().address;
  const rest = wallets.slice(4);
  const job2 = await plan(to2, rest.map((w) => w.address));
  await page.call('POST', `/api/jobs/${job2.id}/execute`, { confirmDestination: to2.slice(-6) });
  await until(async () => (await chain.tokenBalance(token, to2)) > 0n, 'the first transfer of the second batch', 30_000);
  const halfway = await chain.tokenBalance(token, to2);
  await page.kill();
  check('the tab was killed before the batch was done', halfway < 26n * BNB, String(halfway));
  page = await browser.open(url);
  await page.sees('The vault is locked');
  await page.shot('locked');
  await page.type('input[type=password]', PASSWORD);
  await page.click('Unlock');
  await page.sees('Dashboard');
  const again = await page.call<AppState>('GET', '/api/state');
  check('after opening again: 9 keys unlocked, the batch is marked as interrupted', again.vault.keysInMemory === 9 && again.interruptedJobIds.includes(job2.id));
  await page.shot('interrupted');
  await page.call('POST', `/api/jobs/${job2.id}/resume`);
  await finished(job2.id);
  check('second batch: the destination received 5+6+7+8 tokens, each exactly once', (await chain.tokenBalance(token, to2)) === 26n * BNB);
  // One token transfer and one BNB sweep per wallet: any repeated transaction would raise the count.
  const counts = await Promise.all(wallets.map((w) => chain.txCount(w.address)));
  check('every source wallet sent exactly 2 transactions', counts.every((c) => c === 2), counts.join(' '));

  console.log('Files, languages, network');
  const xlsx = await page.call<{ type: string; head: number[] }>('GET', '/api/export/portfolio.xlsx?lang=vi');
  check('Excel export', xlsx.head.join() === '80,75,3,4' && xlsx.type.includes('spreadsheetml'));
  const csv = await page.call<{ size: number }>('GET', '/api/export/transactions.csv');
  check('CSV export', csv.size > 1000);
  await page.eval("location.hash = '#/settings'");
  await page.sees('Settings');
  await page.eval("document.querySelector('button[aria-label^=Language]').click()");
  await page.sees('chạy trong trình duyệt');
  await page.shot('settings-vi');
  check('no custom RPC field in the web version', !(await page.text()).includes('RPC riêng cho'));
  const origins = new Set([...browser.requests].filter((r) => !/^(about|data|blob|chrome)/.test(r)).map((r) => new URL(r).origin));
  const allowed = new Set([new URL(url).origin, new URL(chain.url).origin, ...allowedServers(WEB_CHAINS, null)]);
  check('requests go only to the listed servers', [...origins].every((o) => allowed.has(o)), [...origins].join(' '));
  check('requests to the website only load files', [...browser.requests].filter((r) => r.startsWith(url)).every((r) => /\/($|index\.html|icon\.svg|assets\/[\w.-]+)$|\/#/.test(r)), [...browser.requests].join(' '));
  check('no errors in the browser', browser.problems.length === 0, browser.problems.join('\n'));
}

const timer = setTimeout(() => {
  console.log(' FAIL  took too long');
  void finish(1);
}, LIMIT_MS);

async function finish(code: number): Promise<void> {
  clearTimeout(timer);
  for (const c of cleanups.reverse()) await c();
  await sleep(500);
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  console.log(`${code === 0 ? 'All web version checks passed' : 'Some checks failed'} (${Math.round((Date.now() - started) / 1000)} s)`);
  process.exit(code);
}

try {
  await main();
} catch (err) {
  failures++;
  for (const p of last.browser?.problems ?? []) console.log(`       ${p}`);
  console.log(`       The page showed: ${JSON.stringify((await last.page?.text().catch(() => ''))?.slice(0, 400))}`);
  console.log(` FAIL  ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
}
await finish(failures === 0 ? 0 : 1);
