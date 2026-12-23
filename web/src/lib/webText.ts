import type { UiText } from './i18n.ts';

/** Sentences that would be wrong in the web version, and what it says instead. */
export const WEB_TEXT: Partial<Record<UiText, UiText>> = {
  'Cannot reach the app': 'The web version could not start',
  'An https address. It sees your wallet addresses and transactions, never your private keys. Use the one from the official website of the network, or your own.':
    'An https address that accepts requests from web pages. It sees your wallet addresses and transactions, never your private keys. Use the one from the official website of the network, or your own.',
  'v{0}, running locally': 'v{0}, runs in your browser',
  'The keys will be encrypted with your vault password and saved on this computer.':
    'The keys will be encrypted with your vault password and saved in this browser.',
  'The keys stay in memory only and are gone when the app closes. To save them, create an encrypted vault in Settings.':
    'The keys stay in memory only and are gone when you close or reload this tab. To save them, create an encrypted vault in Settings.',
  'Private keys never leave this computer. Wallet addresses are sent to the RPC and to the enabled data providers to read balances and tokens.':
    'Private keys never leave this browser. Wallet addresses are sent to the RPC and to the enabled data providers to read balances and tokens.',
  'The key is encrypted with your vault password and saved on this computer.':
    'The key is encrypted with your vault password and saved in this browser.',
  'The key stays in memory only and is gone when the app closes.':
    'The key stays in memory only and is gone when you close or reload this tab.',
  'Without it, private keys are gone when the app closes.':
    'Without it, private keys are gone when you close or reload this tab.',
  'You are in a temporary session. Keys are not kept after the app closes.':
    'You are in a temporary session. Keys are gone when you close or reload this tab.',
  'Labels are saved only on this computer.': 'Labels are saved only in this browser.',
  'Deleting the vault removes every private key and API key saved on this computer. Do this only if you have a copy of your private keys somewhere else.':
    'Deleting the vault removes every private key and API key saved in this browser. Do this only if you have a copy of your private keys somewhere else.',
  'Private keys and API keys are encrypted with AES-256-GCM and saved on this computer. If you forget the password, the only way back is to import again from your own copy.':
    'Private keys and API keys are encrypted with AES-256-GCM and saved in this browser. If you forget the password or clear the browser data, the only way back is to import again from your own copy.',
  'The encrypted copy on disk is deleted. Keys keep working until you lock the wallets or close the app.':
    'The encrypted copy in this browser is deleted. Keys keep working until you lock the wallets, or close or reload this tab.',
  'Private keys, your own RPCs and API keys are encrypted on this computer. You enter the password each time you open the app.':
    'Private keys and API keys are encrypted in this browser. You enter the password each time you open this page. Clearing the browser data deletes the vault, so keep your own copy of the keys.',
  'Private keys stay in memory only and are gone when the app closes. Create an encrypted vault if you want to use the same wallets next time.':
    'Private keys stay in memory only and are gone when you close or reload this tab. Create an encrypted vault if you want to use the same wallets next time.',
};
