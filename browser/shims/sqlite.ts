/**
 * The part of `node:sqlite` the core uses, on top of the official SQLite WebAssembly build.
 *
 * In the browser the database is a file in the origin private file system (OPFS). Calls are synchronous like in
 * Node.js, and a commit is flushed to disk before it returns: the engine relies on a signed transaction being saved
 * before it is broadcast.
 */

import type { Database, PreparedStatement, SqlValue } from '@sqlite.org/sqlite-wasm';

type OpenFile = (path: string) => Database;
let openFile: OpenFile | null = null;

/** Must be called once before the first `new DatabaseSync()`, because loading WebAssembly is asynchronous. */
export function provideSqlite(open: OpenFile): void {
  openFile = open;
}

type Row = Record<string, SqlValue>;

/** Compiled statements are kept for reuse. WebAssembly memory is not garbage collected, so the number is limited. */
const MAX_CACHED = 200;

function withCode<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    const code = (err as { resultCode?: number }).resultCode;
    // Like Node.js: the primary SQLite result code is in `errcode`.
    if (code !== undefined) Object.assign(err as object, { errcode: code & 0xff });
    throw err;
  }
}

class StatementSync {
  readonly #db: DatabaseSync;
  readonly #sql: string;

  constructor(db: DatabaseSync, sql: string) {
    this.#db = db;
    this.#sql = sql;
  }

  get(...params: SqlValue[]): Row | undefined {
    return this.#db.use(this.#sql, params, (s) => (s.step() ? (s.get({}) as Row) : undefined));
  }

  all(...params: SqlValue[]): Row[] {
    return this.#db.use(this.#sql, params, (s) => {
      const rows: Row[] = [];
      while (s.step()) rows.push(s.get({}) as Row);
      return rows;
    });
  }

  run(...params: SqlValue[]): { changes: number; lastInsertRowid: number } {
    return this.#db.use(this.#sql, params, (s) => {
      while (s.step());
      return this.#db.lastChange();
    });
  }
}

export class DatabaseSync {
  readonly #db: Database;
  readonly #statements = new Map<string, PreparedStatement>();

  constructor(path: string) {
    if (!openFile) throw new Error('SQLite is not loaded');
    this.#db = openFile(path);
  }

  exec(sql: string): void {
    withCode(() => this.#db.exec(sql));
  }

  prepare(sql: string): StatementSync {
    // Compile now, so a mistake in the SQL shows up here as it does in Node.js.
    this.#statement(sql);
    return new StatementSync(this, sql);
  }

  use<T>(sql: string, params: SqlValue[], fn: (s: PreparedStatement) => T): T {
    return withCode(() => {
      const s = this.#statement(sql);
      try {
        params.forEach((p, i) => {
          if (p === undefined || typeof p === 'boolean') throw new TypeError(`SQLite parameter ${i + 1} cannot be bound`);
          s.bind(i + 1, p);
        });
        return fn(s);
      } finally {
        s.reset(true);
      }
    });
  }

  lastChange(): { changes: number; lastInsertRowid: number } {
    return {
      changes: Number(this.#db.changes()),
      lastInsertRowid: Number(this.#db.selectValue('SELECT last_insert_rowid()')),
    };
  }

  close(): void {
    for (const s of this.#statements.values()) s.finalize();
    this.#statements.clear();
    this.#db.close();
  }

  #statement(sql: string): PreparedStatement {
    let s = this.#statements.get(sql);
    if (s) {
      this.#statements.delete(sql);
    } else {
      s = withCode(() => this.#db.prepare(sql));
      const [oldest] = this.#statements;
      if (this.#statements.size >= MAX_CACHED && oldest) {
        oldest[1].finalize();
        this.#statements.delete(oldest[0]);
      }
    }
    // The most recently used statement goes to the end.
    this.#statements.set(sql, s);
    return s;
  }
}
