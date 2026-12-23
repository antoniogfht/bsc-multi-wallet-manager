import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from './errors.ts';

/**
 * SQLite built into Node.js: no native module has to be compiled on Windows.
 * Amounts are stored as TEXT because an SQLite INTEGER has only 64 bits.
 */

const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;

  CREATE TABLE wallets (
    address TEXT PRIMARY KEY,
    label TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE vault_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    version INTEGER NOT NULL,
    kdf TEXT NOT NULL,
    salt BLOB NOT NULL,
    iv BLOB NOT NULL,
    tag BLOB NOT NULL,
    wrapped_key BLOB NOT NULL
  ) STRICT;

  CREATE TABLE vault_entries (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    iv BLOB NOT NULL,
    tag BLOB NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (kind, id)
  ) STRICT;

  CREATE TABLE tokens (
    chain_id INTEGER NOT NULL,
    address TEXT NOT NULL,
    name TEXT NOT NULL,
    symbol TEXT NOT NULL,
    decimals INTEGER NOT NULL,
    source TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    price_usd TEXT,
    price_source TEXT,
    price_updated_at INTEGER,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (chain_id, address)
  ) STRICT;

  -- Which wallet was ever reported to hold which token, so later refreshes read only those pairs.
  CREATE TABLE wallet_tokens (
    chain_id INTEGER NOT NULL,
    wallet TEXT NOT NULL,
    token TEXT NOT NULL,
    PRIMARY KEY (chain_id, wallet, token)
  ) STRICT;

  -- token = 'native' means the network's own coin.
  CREATE TABLE balances (
    chain_id INTEGER NOT NULL,
    wallet TEXT NOT NULL,
    token TEXT NOT NULL,
    amount TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (chain_id, wallet, token)
  ) STRICT;

  CREATE TABLE wallet_scan (
    chain_id INTEGER NOT NULL,
    wallet TEXT NOT NULL,
    updated_at INTEGER,
    error TEXT,
    PRIMARY KEY (chain_id, wallet)
  ) STRICT;

  CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    chain_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    token TEXT,
    token_symbol TEXT,
    token_name TEXT,
    token_decimals INTEGER,
    destination TEXT NOT NULL,
    mode TEXT NOT NULL,
    fixed_amount TEXT,
    min_balance TEXT,
    auto_fund INTEGER NOT NULL,
    auto_sweep INTEGER NOT NULL,
    concurrency INTEGER NOT NULL,
    funding TEXT,
    warnings TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER
  ) STRICT;

  CREATE TABLE job_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    wallet TEXT NOT NULL,
    status TEXT NOT NULL,
    reason TEXT,
    warning TEXT,
    token_balance TEXT,
    amount TEXT,
    current_bnb TEXT,
    required_bnb TEXT,
    funding_bnb TEXT,
    estimated_fee TEXT,
    gas_limit TEXT,
    fund_state TEXT NOT NULL DEFAULT 'pending',
    transfer_state TEXT NOT NULL DEFAULT 'pending',
    sweep_state TEXT NOT NULL DEFAULT 'pending',
    fund_error TEXT,
    transfer_error TEXT,
    sweep_error TEXT,
    sweep_note TEXT,
    received_amount TEXT,
    swept_bnb TEXT,
    residual_bnb TEXT,
    UNIQUE (job_id, wallet)
  ) STRICT;
  CREATE INDEX idx_items_job ON job_items(job_id, position);

  CREATE TABLE txs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT REFERENCES jobs(id),
    item_id INTEGER REFERENCES job_items(id),
    purpose TEXT NOT NULL,
    chain_id INTEGER NOT NULL,
    from_addr TEXT NOT NULL,
    to_addr TEXT NOT NULL,
    token TEXT,
    token_symbol TEXT,
    token_decimals INTEGER,
    amount TEXT NOT NULL,
    value TEXT NOT NULL,
    nonce INTEGER NOT NULL,
    gas_limit TEXT NOT NULL,
    gas_price TEXT NOT NULL,
    gas_used TEXT,
    fee TEXT,
    hash TEXT NOT NULL UNIQUE,
    -- Signed transaction (contains NO private key). Deleted as soon as the final result is known.
    raw TEXT,
    status TEXT NOT NULL,
    error TEXT,
    block_number TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX idx_txs_item ON txs(item_id);
  CREATE INDEX idx_txs_addr ON txs(chain_id, from_addr, nonce);
  CREATE INDEX idx_txs_status ON txs(status);
  `,
  `
  -- Last time a data source listed the tokens of a wallet, so the next scan starts with the oldest ones.
  CREATE TABLE wallet_discovery (
    chain_id INTEGER NOT NULL,
    wallet TEXT NOT NULL,
    checked_at INTEGER NOT NULL,
    truncated INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (chain_id, wallet)
  ) STRICT;
  `,
  `
  -- Gas and batch settings now belong to one network. Until here there was one set, used on BNB Smart Chain.
  INSERT OR IGNORE INTO settings (key, value) SELECT 'network:56', value FROM settings WHERE key = 'app';
  INSERT OR IGNORE INTO settings (key, value) SELECT 'network:97', value FROM settings WHERE key = 'app';
  INSERT OR IGNORE INTO settings (key, value) SELECT 'price:56', value FROM settings WHERE key = 'bnb_price';
  DELETE FROM settings WHERE key = 'bnb_price';
  `,
];

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // Two copies of the app on one database could hand out the same nonce, so the second one must be refused.
  try {
    db.exec('PRAGMA locking_mode = EXCLUSIVE');
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('BEGIN EXCLUSIVE; COMMIT');
  } catch (err) {
    db.close();
    if ((err as { errcode?: number }).errcode !== 5) throw err;
    throw new AppError('ALREADY_RUNNING', 'Another copy of the app is using this data folder', 409);
  }
  // FULL: a signed transaction must be on disk before it is broadcast, even if the power fails.
  db.exec('PRAGMA synchronous = FULL');
  db.exec('PRAGMA foreign_keys = ON');
  // Overwrite deleted data with zeros (encrypted keys, API keys).
  db.exec('PRAGMA secure_delete = ON');
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v] as string);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

/** Synchronous database transaction; rolls back on error. */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
