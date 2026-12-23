/** A real EVM chain running locally (Anvil) for the integration tests and the demo. No real money. */

import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeDeployData, encodeFunctionData } from 'viem';
import type { Abi, Hex } from 'viem';
import type { Address } from '../../shared/types.ts';
import { MULTICALL3 } from '../../server/core/networks.ts';

const here = dirname(fileURLToPath(import.meta.url));
const ANVIL = join(here, '..', '..', 'node_modules', '@foundry-rs', 'anvil-win32-amd64', 'bin', 'anvil.exe');

interface Artifact {
  abi: Abi;
  bytecode: Hex;
  deployed: Hex;
}
export type ContractName =
  | 'TestToken'
  | 'FeeToken'
  | 'FalseToken'
  | 'BlockedToken'
  | 'SilentToken'
  | 'LateRevertToken'
  | 'LegacyToken'
  | 'GasBombToken'
  | 'MiniMulticall3';

const artifacts = JSON.parse(readFileSync(join(here, '..', 'contracts', 'artifacts.json'), 'utf8')) as Record<
  ContractName,
  Artifact
>;

export const GWEI = 10n ** 9n;
export const BNB = 10n ** 18n;
/** Anvil always suggests this price when the base fee is 0. Real BSC is about 20 times cheaper (0.05 gwei). */
export const GAS_PRICE = GWEI;

const DEPLOYER: Address = '0x00000000000000000000000000000000000D3B10';

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createNetServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

export interface TestChainOptions {
  port?: number;
  chainId?: number;
  blockTime?: number;
  forkUrl?: string;
  /** Rules of an OP Stack network, including its layer 1 fee, or of Celo. */
  rules?: 'optimism' | 'celo';
}

export class TestChain {
  readonly url: string;
  readonly #process: ChildProcess;
  #id = 0;

  private constructor(url: string, process: ChildProcess) {
    this.url = url;
    this.#process = process;
  }

  static async start(options: TestChainOptions = {}): Promise<TestChain> {
    const port = options.port ?? (await freePort());
    const args = [
      '--port', String(port),
      '--host', '127.0.0.1',
      '--chain-id', String(options.chainId ?? 31337),
      '--block-base-fee-per-gas', '0',
      '--silent',
    ];
    if (options.blockTime) args.push('--block-time', String(options.blockTime));
    if (options.rules) args.push(...(options.rules === 'celo' ? ['--celo'] : ['--network', options.rules]));
    if (options.forkUrl) args.push('--fork-url', options.forkUrl, '--retries', '8', '--timeout', '30000');
    const child = spawn(ANVIL, args, { stdio: 'ignore', windowsHide: true });
    const chain = new TestChain(`http://127.0.0.1:${port}`, child);
    for (let i = 0; i < 300; i++) {
      if (child.exitCode !== null) throw new Error(`Anvil exited early with code ${child.exitCode}`);
      try {
        await chain.rpc('eth_chainId');
        if (!options.forkUrl) await chain.rpc('anvil_setCode', [MULTICALL3, artifacts.MiniMulticall3.deployed]);
        return chain;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    child.kill();
    throw new Error('Anvil did not start');
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      if (this.#process.exitCode !== null) return resolve();
      this.#process.once('exit', () => resolve());
      this.#process.kill();
    });
  }

  async rpc<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.#id, method, params }),
    });
    const body = (await res.json()) as { result?: T; error?: { message: string } };
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result as T;
  }

  async setBalance(address: Address, wei: bigint): Promise<void> {
    await this.rpc('anvil_setBalance', [address, `0x${wei.toString(16)}`]);
  }

  async balance(address: Address): Promise<bigint> {
    return BigInt(await this.rpc<string>('eth_getBalance', [address, 'latest']));
  }

  async txCount(address: Address): Promise<number> {
    return Number(await this.rpc<string>('eth_getTransactionCount', [address, 'latest']));
  }

  automine(on: boolean): Promise<unknown> {
    return this.rpc('evm_setAutomine', [on]);
  }

  mine(blocks = 1): Promise<unknown> {
    return this.rpc('anvil_mine', [`0x${blocks.toString(16)}`]);
  }

  /** Sends a transaction from any address, only a simulated chain allows this. */
  async sendAs(from: Address, to: Address | null, data: Hex, value = 0n): Promise<Hex> {
    await this.rpc('anvil_impersonateAccount', [from]);
    const hash = await this.rpc<Hex>('eth_sendTransaction', [
      { from, ...(to ? { to } : {}), data, value: `0x${value.toString(16)}`, gas: '0x4c4b40' },
    ]);
    await this.rpc('anvil_stopImpersonatingAccount', [from]);
    return hash;
  }

  async #receipt(hash: Hex): Promise<{ status: Hex; contractAddress: Address | null }> {
    for (let i = 0; i < 100; i++) {
      const r = await this.rpc<{ status: Hex; contractAddress: Address | null } | null>('eth_getTransactionReceipt', [hash]);
      if (r) return r;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('No receipt');
  }

  async deploy(name: ContractName, args: unknown[] = []): Promise<Address> {
    const { getAddress } = await import('viem');
    await this.setBalance(DEPLOYER, 1000n * BNB);
    const { abi, bytecode } = artifacts[name];
    const hash = await this.sendAs(DEPLOYER, null, encodeDeployData({ abi, bytecode, args }));
    const r = await this.#receipt(hash);
    if (r.status !== '0x1' || !r.contractAddress) throw new Error(`Could not deploy ${name}`);
    return getAddress(r.contractAddress);
  }

  async write(contract: Address, name: ContractName, functionName: string, args: unknown[]): Promise<void> {
    const hash = await this.sendAs(
      DEPLOYER,
      contract,
      encodeFunctionData({ abi: artifacts[name].abi, functionName, args }),
    );
    const r = await this.#receipt(hash);
    if (r.status !== '0x1') throw new Error(`${functionName} reverted`);
  }

  mint(token: Address, to: Address, amount: bigint): Promise<void> {
    return this.write(token, 'TestToken', 'mint', [to, amount]);
  }

  async tokenBalance(token: Address, wallet: Address): Promise<bigint> {
    const data = encodeFunctionData({ abi: artifacts.TestToken.abi, functionName: 'balanceOf', args: [wallet] });
    return BigInt(await this.rpc<string>('eth_call', [{ to: token, data }, 'latest']));
  }
}

export type Interceptor = (call: { method: string; params: unknown[] }) =>
  | 'pass'
  /** Forwards to the chain but never answers: simulates a timeout after the node received the request. */
  | 'swallow'
  /** Neither forwards nor answers. */
  | 'hang'
  | { status?: number; error?: { code: number; message: string }; result?: unknown };

/** RPC proxy that simulates faulty nodes. Forwards everything by default. */
export class FaultyRpc {
  readonly url: string;
  readonly calls: string[] = [];
  intercept: Interceptor = () => 'pass';
  readonly #server: Server;

  private constructor(url: string, server: Server) {
    this.url = url;
    this.#server = server;
  }

  static async start(target: string): Promise<FaultyRpc> {
    const port = await freePort();
    const holder: { proxy?: FaultyRpc } = {};
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        void (async () => {
          const body = Buffer.concat(chunks).toString('utf8');
          const call = JSON.parse(body) as { id: number; method: string; params: unknown[] };
          const proxy = holder.proxy as FaultyRpc;
          proxy.calls.push(call.method);
          const verdict = proxy.intercept(call);
          if (verdict === 'hang') return;
          if (typeof verdict === 'object') {
            res.writeHead(verdict.status ?? 200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, ...(verdict.error ? { error: verdict.error } : { result: verdict.result }) }));
            return;
          }
          const upstream = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
          const text = await upstream.text();
          if (verdict === 'swallow') return;
          res.writeHead(upstream.status, { 'content-type': 'application/json' });
          res.end(text);
        })().catch(() => res.destroy());
      });
    });
    await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
    const proxy = new FaultyRpc(`http://127.0.0.1:${port}`, server);
    holder.proxy = proxy;
    return proxy;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      this.#server.close(() => resolve());
      this.#server.closeAllConnections();
    });
  }
}
