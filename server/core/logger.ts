/**
 * Logger with a filter for sensitive data. Every string goes through `redact` before it reaches the console
 * or the log file, including error messages of third-party libraries.
 */

/** No word boundary is required: a key glued to other text ("key_ab12...") must be hidden too. */
const HEX_64 = /(?:0x)?[0-9a-fA-F]{64,}/g;
const LONG_HEX = /0x[0-9a-fA-F]{130,}/g;
const URL_RE = /\b(https?|wss?):\/\/[^\s"'<>)]+/gi;

export function redact(input: string): string {
  return input
    .replace(LONG_HEX, '0x[long-data-hidden]')
    .replace(URL_RE, (raw) => {
      try {
        const u = new URL(raw);
        return `${u.protocol}//${u.host}/[hidden]`;
      } catch {
        return '[url-hidden]';
      }
    })
    // 64 hex characters can be a private key or a tx hash. They cannot be told apart, so everything is hidden.
    .replace(HEX_64, '0x[hidden]');
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

let minLevel: LogLevel = (process.env['LOG_LEVEL'] as LogLevel | undefined) ?? 'info';

export function setLogLevel(level: LogLevel): void {
  minLevel = level;
}

function write(level: LogLevel, message: string): void {
  if (ORDER[level] < (ORDER[minLevel] ?? 1)) return;
  const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${redact(message)}\n`;
  if (level === 'error' || level === 'warn') process.stderr.write(line);
  else process.stdout.write(line);
}

export const log = {
  debug: (m: string): void => write('debug', m),
  info: (m: string): void => write('info', m),
  warn: (m: string): void => write('warn', m),
  error: (m: string): void => write('error', m),
};
