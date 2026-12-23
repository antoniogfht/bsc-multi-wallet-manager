# Contributing

Thank you for helping. This app handles private keys and moves assets, so small, well-tested changes are preferred over large ones.

## Before you start

- **Never** put a private key, seed phrase, password, API key, `.env` file or anything from the `data` folder in an issue, a commit, a test or a screenshot.
- Report security problems privately, as described in [SECURITY.md](SECURITY.md).
- For a larger change, open an issue first so we can agree on the direction.

Out of scope for now: hosted services that hold keys or data, user accounts, telemetry, and anything that sends private keys or user data to a server.

## Development setup

You need Windows 11, Git and Node.js 24 or later.

```powershell
git clone https://github.com/antoniogfht/bsc-multi-wallet-manager.git
cd bsc-multi-wallet-manager
npm ci
npm run check
```

`npm run demo` starts the app with a simulated chain and sample wallets. `npm run dev:server` and `npm run dev:web` run the backend and the frontend with automatic reload.

## Conventions

- English for code, comments, documentation and commit messages.
- Strict TypeScript. No `any` without a reason, and no unawaited promise (`npm run lint` checks this).
- Amounts are `BigInt` in the smallest unit, and integer strings in the API. Never use floating point for money.
- Interface text goes through `tr('…')`. Add the Vietnamese translation to `web/src/lib/vi.ts`, and for server messages to `shared/messages.vi.ts`. A test fails when one is missing. If you do not speak Vietnamese, write the English text and mention it in the pull request.
- Errors shown to the user must not repeat what the user typed, because it could be a private key.
- Every log message goes through `server/core/logger.ts`.
- New dependencies need a good reason. They must have a permissive license and a pinned version.

### Adding a built-in network

1. Add it to `server/core/networks.ts` with public RPCs that accept requests from web pages, and with token addresses from an official source.
2. Compare real transactions with the fee model: the balance of a sender before and after a block, minus the amount sent, must equal the predicted fee.
3. Run `npm run test:live -- <chain ID>` and `npm run test:fork -- <chain ID>`.
4. Add the hosts to [PRIVACY.md](PRIVACY.md).

### Rules for transaction code

1. Sign, save to the database, then broadcast, in this order.
2. A missing response is not a failure. Keep the transaction pending and ask the network.
3. Never sign a new transaction for a wallet while an earlier one has no conclusion.
4. Every path that moves assets needs a preview and a confirmation that the server checks.

## Branches and pull requests

1. Fork the repository and create a branch from `main`, for example `fix/nonce-recovery` or `feature/token-filter`.
2. Keep one topic per pull request.
3. Add or update tests. A bug fix should include a test that fails without the fix.
4. Run `npm run check` and make sure it passes.
5. Update the documentation and [CHANGELOG.md](CHANGELOG.md) if users will notice the change. Update [PRIVACY.md](PRIVACY.md) if the app contacts a new service or sends new data.
6. Describe what changed, why, and how you tested it.

Commit messages are short and in the imperative mood: `Fix duplicate transfer after a restart`.

## Tests

| Command | What it does |
| --- | --- |
| `npm run test:unit` | Pure functions, vault, translations |
| `npm run test:integration` | The whole app against a local EVM (Anvil) |
| `npm run test:fork` | Real token contracts on a local fork of every main network, needs Internet access. Add chain IDs to test only those: `npm run test:fork -- 8453` |
| `npm run test:live` | Reads public data from every built-in network, sends nothing |

Tests must generate random wallets or use the well-known Anvil test keys. They must never send a transaction to a public network and never need real funds. Continuous integration runs the type check, the linter, the unit and integration tests and the build.

## License

By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE) and you confirm that you have the right to submit it. Do not copy code from projects with an incompatible license, and name the source if you adapt code from elsewhere.
