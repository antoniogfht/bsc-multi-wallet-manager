import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IndexerName } from '../shared/types.ts';

export const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const APP_ID = 'bsc-multi-wallet-manager';
export const APP_VERSION = '1.0.0';

export interface Config {
  port: number;
  dataDir: string;
  webDir: string;
  /** Enables the simulated network 31337. Only for the demo and the tests. */
  localRpcUrl: string | null;
  envRpcUrls: { 56: string[]; 97: string[] };
  envApiKeys: Record<IndexerName, string | null>;
}

const list = (v: string | undefined): string[] =>
  (v ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

const text = (v: string | undefined): string | null => {
  const t = v?.trim();
  return t ? t : null;
};

export function loadConfig(): Config {
  const envFile = join(ROOT_DIR, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const env = process.env;
  const port = Number(env['PORT'] ?? '3000');
  return {
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 3000,
    dataDir: resolve(ROOT_DIR, env['DATA_DIR'] ?? 'data'),
    webDir: join(ROOT_DIR, 'dist', 'web'),
    localRpcUrl: text(env['LOCAL_RPC_URL']),
    envRpcUrls: { 56: list(env['BSC_RPC_URLS']), 97: list(env['BSC_TESTNET_RPC_URLS']) },
    envApiKeys: {
      moralis: text(env['MORALIS_API_KEY']),
      ankr: text(env['ANKR_API_KEY']),
      nodereal: text(env['NODEREAL_API_KEY']),
      binplorer: text(env['BINPLORER_API_KEY']),
    },
  };
}
