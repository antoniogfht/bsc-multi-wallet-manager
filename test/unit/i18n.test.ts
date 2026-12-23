/**
 * Makes sure no text is missing its Vietnamese translation: reads the source code with the TypeScript
 * parser, collects the sentences shown to the user and compares them with the dictionaries.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fill, SLOT, vietnameseOf } from '../../shared/i18n.ts';
import { EXPORT_VI, SERVER_VI } from '../../shared/messages.vi.ts';
import { UI_VI } from '../../web/src/lib/vi.ts';

const VIETNAMESE = /[À-ÃÈ-ÊÌÍÒ-ÕÙÚÝà-ãè-êìíò-õùúýĂăĐđĨĩŨũƠơƯưẠ-ỹ]/;

interface Found {
  text: string;
  where: string;
  node: ts.Node;
  src: ts.SourceFile;
}

function sourceFiles(dir: string, skip: readonly string[]): string[] {
  return (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !skip.includes(f.replaceAll('\\', '/')))
    .map((f) => join(dir, f));
}

/** Every string of the files. Variables in template strings become {0}, {1}... like the keys of the dictionary. */
function stringsIn(files: string[]): Found[] {
  const found: Found[] = [];
  for (const file of files) {
    const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const add = (node: ts.Node, text: string): void => {
      const { line } = src.getLineAndCharacterOfPosition(node.getStart(src));
      found.push({ text, where: `${file}:${line + 1}`, node, src });
    };
    const visit = (node: ts.Node): void => {
      if (ts.isTemplateExpression(node)) {
        add(node, node.head.text + node.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join(''));
      } else if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) add(node, node.text);
      ts.forEachChild(node, visit);
    };
    visit(src);
  }
  return found;
}

/** The string is passed directly to one of these functions. */
const argumentOf = ({ node, src }: Found, names: RegExp): boolean =>
  ts.isCallExpression(node.parent) && names.test(node.parent.expression.getText(src));

/** Technical terms that stay the same in both languages. */
const TERMS = [
  ...['Block', 'Blockchain', 'CSV', 'Cancel', 'Cancelled', 'Completed'],
  ...['Contract', 'Contract address', 'EVM Multi-Wallet', 'Excel', 'Failed', 'Gas', 'Gas Funding', 'Gas Manager', 'Import private key', 'Manager', 'Pending'],
  ...['Private key', 'Processing', 'RPC', 'RPC URL', 'Skipped', 'Success', 'Sweep', 'Token', 'evm-wallet-manager.pages.dev/app/', 'Tx hash', 'USD', 'gwei'],
];
/** Product names and HTTP status lines in server messages. */
const NAMES = /^(Contract address|Tx hash|BNB Smart Chain( Testnet)?|Ethereum Sepolia|Arbitrum One|OP Mainnet|Binance Web3|NodeReal MegaNode|(\{0\}: )?HTTP \{\d\})$/;

/** At least two words, starting with a letter: a sentence rather than a code, a CSS class or a path. */
const isSentence = (s: string): boolean => /^(\{0\}:? )?[A-Z][\w']* [\w{(]/.test(s.trim());
const list = (found: Found[]): string[] => found.map((f) => `${f.where} ${f.text.trim()}`);
const slots = (s: string): Set<string> => new Set([...s.matchAll(SLOT)].map((m) => m[1] as string));

describe('Vietnamese dictionaries', () => {
  const ui = stringsIn(sourceFiles('web/src', ['lib/vi.ts']));
  const server = stringsIn(sourceFiles('server', [])).filter(
    (f) =>
      // Console logs and SQL are not text of the interface.
      !argumentOf(f, /^log\.\w+$/) &&
      !/^[\s-]*(Last time|CREATE|SELECT|INSERT|UPDATE|DELETE|PRAGMA|BEGIN|COMMIT|ROLLBACK)\b/.test(f.text) &&
      !/server.(index|core.logger)\.ts/.test(f.where),
  );

  it('the source code contains no Vietnamese outside the dictionaries', () => {
    const button = expect.stringContaining('Chuyển sang tiếng Việt');
    expect(list([...ui, ...server].filter((f) => VIETNAMESE.test(f.text)))).toEqual([button]);
  });

  it('every text written directly in a component goes through the translation function', () => {
    const raw = ui.filter((f) => ts.isJsxText(f.node) && /[A-Za-z]{2}/.test(f.text));
    expect(list(raw.filter((f) => !TERMS.includes(f.text.trim())))).toEqual([]);
    const attributes = ui.filter((f) => ts.isJsxAttribute(f.node.parent) && isSentence(f.text) && !TERMS.includes(f.text));
    expect(list(attributes)).toEqual([]);
  });

  it('every entry of the interface dictionary is used in the code', () => {
    const used = new Set(ui.map((f) => f.text));
    expect(Object.keys(UI_VI).filter((k) => !used.has(k))).toEqual([]);
  });

  it('every sentence produced by the server has a translation', () => {
    const sentences = server.filter((f) => isSentence(f.text) && !NAMES.test(f.text));
    expect(sentences.length).toBeGreaterThan(150);
    expect(list(sentences.filter((f) => !(f.text in SERVER_VI) && !(f.text in EXPORT_VI)))).toEqual([]);
  });

  it('every entry of the server dictionary is used in the code', () => {
    const used = new Set(server.map((f) => f.text));
    const unused = [...Object.keys(SERVER_VI), ...Object.keys(EXPORT_VI)].filter((k) => !used.has(k));
    expect(unused).toEqual([]);
  });

  it('the gas funding wallet is always called Master Gas Wallet', () => {
    const shown = [...ui, ...server].map((f) => f.text).concat(...[UI_VI, SERVER_VI, EXPORT_VI].map((d) => Object.entries(d).flat()));
    expect(shown.filter((s) => /ví A\b|wallet A\b/i.test(s))).toEqual([]);
  });

  it('keys are in English, translations are not empty and use the same arguments', () => {
    for (const [en, vi] of [...Object.entries(UI_VI), ...Object.entries(SERVER_VI), ...Object.entries(EXPORT_VI)]) {
      expect(en).not.toMatch(VIETNAMESE);
      expect(vi.trim(), en).not.toBe('');
      expect(slots(vi), en).toEqual(slots(en));
    }
  });
});

describe('translating sentences of the server', () => {
  it('picks the singular and the plural form', () => {
    expect(fill('{0} {0|wallet|wallets}', [1])).toBe('1 wallet');
    expect(fill('{0} {0|wallet|wallets}', [25])).toBe('25 wallets');
    expect(fill('{0} wallets', ['$&'])).toBe('$& wallets');
  });

  it('keeps numbers, addresses and original errors inside a sentence', () => {
    expect(vietnameseOf('Not enough BNB for gas: has 0.0001, needs 0.0025')).toBe('Không đủ BNB trả gas: có 0.0001, cần 0.0025');
    expect(vietnameseOf('No USDT in this wallet')).toBe('Không có USDT');
    expect(vietnameseOf('No BNB in this wallet')).toBe('Không có BNB');
    expect(vietnameseOf('No wallet is eligible')).toBe('Không có ví nào đủ điều kiện');
    expect(vietnameseOf('The destination wallet has a wrong checksum, a character may have been mistyped')).toBe(
      'Ví đích sai checksum, có thể đã bị gõ nhầm ký tự',
    );
    expect(vietnameseOf('The node rejected the transaction: max fee per gas less than block base fee')).toBe(
      'Node từ chối giao dịch: max fee per gas less than block base fee',
    );
  });

  it('also translates a sentence nested inside another one', () => {
    expect(vietnameseOf('Binplorer failed for 2/5 wallets: Binplorer: the API key is invalid or has no permission')).toBe(
      'Binplorer lỗi ở 2/5 ví: Binplorer: API key không hợp lệ hoặc không có quyền',
    );
    expect(vietnameseOf('Could not connect to any RPC: bsc.example.org: HTTP 502, the response is not JSON')).toBe(
      'Không kết nối được RPC: bsc.example.org: HTTP 502, phản hồi không phải JSON',
    );
    expect(vietnameseOf('You cannot delete wallets while a batch is running')).toBe('Không thể xóa ví khi đang có đợt giao dịch chạy');
    expect(vietnameseOf('The balance changed after gas funding: Not enough USDT in this wallet')).toBe(
      'Số dư thay đổi sau khi cấp gas: Không đủ USDT',
    );
    expect(vietnameseOf('Could not check the PancakeSwap token list: PancakeSwap token list: HTTP 500')).toBe(
      'Không đối chiếu được danh sách token PancakeSwap: danh sách token PancakeSwap: HTTP 500',
    );
    expect(vietnameseOf('Error: fetch https://rpc.example.org/[hidden] failed')).toBe('Lỗi: fetch https://rpc.example.org/[đã-ẩn] failed');
  });

  it('leaves unknown text alone', () => {
    for (const text of ['', 'execution reverted', 'constructor', 'My wallet', 'nonce too low: next nonce 5, tx nonce 4']) {
      expect(vietnameseOf(text)).toBe(text);
    }
  });
});
