/** Compiles the test contracts into artifacts.json. Run it again only after editing the .sol file. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const solc = createRequire(import.meta.url)('solc') as { compile(input: string): string };
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'contracts');
const source = 'TestTokens.sol';

interface Output {
  errors?: { severity: string; formattedMessage: string }[];
  contracts: Record<
    string,
    Record<string, { abi: unknown; evm: { bytecode: { object: string }; deployedBytecode: { object: string } } }>
  >;
}

const output = JSON.parse(
  solc.compile(
    JSON.stringify({
      language: 'Solidity',
      sources: { [source]: { content: readFileSync(join(dir, source), 'utf8') } },
      settings: {
        evmVersion: 'shanghai',
        optimizer: { enabled: true, runs: 200 },
        outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
      },
    }),
  ),
) as Output;

const errors = (output.errors ?? []).filter((e) => e.severity === 'error');
if (errors.length > 0) {
  console.error(errors.map((e) => e.formattedMessage).join('\n'));
  process.exit(1);
}

const artifacts = Object.fromEntries(
  Object.entries(output.contracts[source] ?? {}).map(([name, c]) => [
    name,
    { abi: c.abi, bytecode: `0x${c.evm.bytecode.object}`, deployed: `0x${c.evm.deployedBytecode.object}` },
  ]),
);
writeFileSync(join(dir, 'artifacts.json'), `${JSON.stringify(artifacts, null, 1)}\n`);
console.log(`Compiled: ${Object.keys(artifacts).join(', ')}`);
