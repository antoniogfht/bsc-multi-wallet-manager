import type { Address, ChainId, NetworkInfo } from '../../shared/types.ts';

export const MULTICALL3: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';

export interface NetworkDef extends NetworkInfo {
  defaultRpcs: string[];
  defaultTokens: Address[];
}

/** Each public RPC below was called while building the app and returned the right chain ID. */
const MAINNET: NetworkDef = {
  chainId: 56,
  name: 'BNB Smart Chain Mainnet',
  nativeSymbol: 'BNB',
  explorer: 'https://bscscan.com',
  isTest: false,
  defaultRpcs: [
    'https://bsc-dataseed.bnbchain.org',
    'https://bsc-dataseed1.defibit.io',
    'https://bsc-dataseed1.ninicoin.io',
    'https://bsc-rpc.publicnode.com',
    'https://1rpc.io/bnb',
  ],
  defaultTokens: [
    '0x55d398326f99059fF775485246999027B3197955', // USDT
    '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', // USDC
    '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56', // BUSD
    '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409', // FDUSD
    '0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3', // DAI
    '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', // WBNB
    '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', // BTCB
    '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', // ETH
    '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', // CAKE
  ],
};

const TESTNET: NetworkDef = {
  chainId: 97,
  name: 'BNB Smart Chain Testnet',
  nativeSymbol: 'tBNB',
  explorer: 'https://testnet.bscscan.com',
  isTest: true,
  defaultRpcs: ['https://bsc-testnet-dataseed.bnbchain.org', 'https://bsc-testnet.drpc.org'],
  defaultTokens: [
    '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd', // USDT testnet
    '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd', // WBNB testnet
  ],
};

function localNetwork(url: string): NetworkDef {
  return {
    chainId: 31337,
    name: 'Local simulated chain',
    nativeSymbol: 'BNB',
    explorer: null,
    isTest: true,
    defaultRpcs: [url],
    defaultTokens: [],
  };
}

export function buildNetworks(localRpcUrl: string | null): Map<ChainId, NetworkDef> {
  const map = new Map<ChainId, NetworkDef>([
    [56, MAINNET],
    [97, TESTNET],
  ]);
  if (localRpcUrl) map.set(31337, localNetwork(localRpcUrl));
  return map;
}

export function toNetworkInfo(n: NetworkDef): NetworkInfo {
  return {
    chainId: n.chainId,
    name: n.name,
    nativeSymbol: n.nativeSymbol,
    explorer: n.explorer,
    isTest: n.isTest,
  };
}
