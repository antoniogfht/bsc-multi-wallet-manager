import type { Address, ChainId, GasSettings, NetworkInfo } from '../../shared/types.ts';

export const MULTICALL3: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';

/**
 * How a network charges a transaction. Each built-in network was compared with real transactions: the balance of the
 * sender before and after the block, minus the amount sent, must equal what the model predicts.
 *
 * - exact: gas used × gas price, and a plain transfer to a normal wallet always uses 21,000 gas.
 * - op: the same plus a data fee for layer 1, which a contract of the network predicts (OP Stack).
 * - scroll: like op, with a different contract.
 * - estimate: a plain transfer needs an amount of gas that changes over time (Arbitrum, and networks we do not know).
 */
export type FeeModel = 'exact' | 'op' | 'scroll' | 'estimate';

export interface NetworkDefaults {
  gas: Pick<GasSettings, 'priceMultiplierPct' | 'minGasPriceGwei' | 'maxGasPriceGwei' | 'masterReserveBnb'>;
  batch: { confirmations: number; receiptTimeoutSec: number };
}

/** Where tokens and prices of a network can be looked up. Everything missing here is simply not asked. */
export interface NetworkSources {
  /** Names of the network at the price APIs. Never set for test networks: their coins have no value. */
  prices?: { coin: string; llama: string; dex: string };
  /** Public token list, used as candidates for balanceOf. The request contains no wallet address. */
  list?: { title: string; url: string };
  /** Lists every token of a wallet without an API key. */
  open?: { title: 'Binplorer' | 'Ethplorer'; host: string };
  binance?: boolean;
  /** Names of the network at providers that need the user's own API key. */
  moralis?: string;
  ankr?: string;
  nodereal?: boolean;
}

export interface NetworkDef extends Pick<NetworkInfo, 'chainId' | 'name' | 'nativeSymbol' | 'explorer' | 'isTest' | 'custom'> {
  fees: FeeModel;
  defaultRpcs: string[];
  defaultTokens: Address[];
  defaults: NetworkDefaults;
  sources: NetworkSources;
}

const defaults = (
  [minGasPriceGwei, maxGasPriceGwei]: [min: string, max: string],
  priceMultiplierPct: number,
  masterReserveBnb: string,
  [confirmations, receiptTimeoutSec]: [blocks: number, seconds: number],
): NetworkDefaults => ({
  gas: { priceMultiplierPct, minGasPriceGwei, maxGasPriceGwei, masterReserveBnb },
  batch: { confirmations, receiptTimeoutSec },
});

const PANCAKE = { title: 'PancakeSwap token list', url: 'https://tokens.pancakeswap.finance/pancakeswap-extended.json' };
const UNISWAP = { title: 'Uniswap token list', url: 'https://tokens.uniswap.org/' };
/** CoinGecko lists thousands of tokens on Ethereum, Base and Arbitrum, too many to check per wallet. */
const coingecko = (platform: string): NonNullable<NetworkSources['list']> => ({
  title: 'CoinGecko token list',
  url: `https://tokens.coingecko.com/${platform}/all.json`,
});

type BuiltIn = Omit<NetworkDef, 'custom' | 'isTest'> & { isTest?: true };

/** Each public RPC below was called while building the app, returned the right chain ID and accepts web pages. */
const BUILT_IN: BuiltIn[] = [
  {
    chainId: 56,
    name: 'BNB Smart Chain',
    nativeSymbol: 'BNB',
    explorer: 'https://bscscan.com',
    fees: 'exact',
    defaultRpcs: [
      'https://bsc-dataseed.bnbchain.org',
      'https://bsc-dataseed1.defibit.io',
      'https://bsc-dataseed1.ninicoin.io',
      'https://bsc-rpc.publicnode.com',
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
    defaults: defaults(['0.05', '5'], 110, '0.001', [3, 90]),
    sources: {
      prices: { coin: 'binancecoin', llama: 'bsc', dex: 'bsc' },
      list: PANCAKE,
      open: { title: 'Binplorer', host: 'api.binplorer.com' },
      binance: true,
      moralis: 'bsc',
      ankr: 'bsc',
      nodereal: true,
    },
  },
  {
    chainId: 1,
    name: 'Ethereum',
    nativeSymbol: 'ETH',
    explorer: 'https://etherscan.io',
    fees: 'exact',
    defaultRpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://gateway.tenderly.co/public/mainnet'],
    defaultTokens: [
      '0xdAC17F958D2ee523a2206206994597C13D831ec7', // USDT
      '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', // USDC
      '0x6B175474E89094C44Da98b954EedeAC495271d0F', // DAI
      '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', // WETH
      '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', // WBTC
      '0x514910771AF9Ca656af840dff83E8264EcF986CA', // LINK
      '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984', // UNI
    ],
    // The base fee can rise 12.5% per block, so a little more headroom keeps transactions from getting stuck.
    defaults: defaults(['0.01', '30'], 125, '0.002', [2, 300]),
    sources: {
      prices: { coin: 'ethereum', llama: 'ethereum', dex: 'ethereum' },
      list: UNISWAP,
      open: { title: 'Ethplorer', host: 'api.ethplorer.io' },
      moralis: '0x1',
      ankr: 'eth',
    },
  },
  {
    chainId: 8453,
    name: 'Base',
    nativeSymbol: 'ETH',
    explorer: 'https://basescan.org',
    fees: 'op',
    defaultRpcs: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com', 'https://base.drpc.org'],
    defaultTokens: [
      '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // USDC
      '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', // USDT
      '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', // DAI
      '0x4200000000000000000000000000000000000006', // WETH
      '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', // cbBTC
    ],
    defaults: defaults(['0.000001', '1'], 120, '0.0002', [3, 90]),
    sources: { prices: { coin: 'ethereum', llama: 'base', dex: 'base' }, list: UNISWAP, moralis: '0x2105', ankr: 'base' },
  },
  {
    chainId: 42161,
    name: 'Arbitrum One',
    nativeSymbol: 'ETH',
    explorer: 'https://arbiscan.io',
    fees: 'estimate',
    defaultRpcs: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com', 'https://arbitrum.drpc.org'],
    defaultTokens: [
      '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', // USDT
      '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', // USDC
      '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8', // USDC.e
      '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', // DAI
      '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', // WETH
      '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', // WBTC
      '0x912CE59144191C1204E64559FE8253a0e49E6548', // ARB
    ],
    defaults: defaults(['0.001', '2'], 120, '0.0002', [5, 90]),
    sources: { prices: { coin: 'ethereum', llama: 'arbitrum', dex: 'arbitrum' }, list: UNISWAP, moralis: '0xa4b1', ankr: 'arbitrum' },
  },
  {
    chainId: 10,
    name: 'OP Mainnet',
    nativeSymbol: 'ETH',
    explorer: 'https://optimistic.etherscan.io',
    fees: 'op',
    defaultRpcs: ['https://mainnet.optimism.io', 'https://optimism-rpc.publicnode.com', 'https://optimism.drpc.org'],
    defaultTokens: [
      '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', // USDT
      '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', // USDC
      '0x7F5c764cBc14f9669B88837ca1490cCa17c31607', // USDC.e
      '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', // DAI
      '0x4200000000000000000000000000000000000006', // WETH
      '0x4200000000000000000000000000000000000042', // OP
    ],
    defaults: defaults(['0.000001', '1'], 120, '0.0002', [3, 90]),
    sources: {
      prices: { coin: 'ethereum', llama: 'optimism', dex: 'optimism' },
      list: coingecko('optimistic-ethereum'),
      moralis: '0xa',
      ankr: 'optimism',
    },
  },
  {
    chainId: 137,
    name: 'Polygon',
    nativeSymbol: 'POL',
    explorer: 'https://polygonscan.com',
    fees: 'exact',
    defaultRpcs: ['https://polygon.drpc.org', 'https://polygon.publicnode.com', 'https://gateway.tenderly.co/public/polygon'],
    defaultTokens: [
      '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', // USDT
      '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', // USDC
      '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', // USDC.e
      '0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063', // DAI
      '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', // WPOL
      '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', // WETH
      '0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6', // WBTC
    ],
    defaults: defaults(['25', '2000'], 120, '0.5', [5, 180]),
    sources: {
      prices: { coin: 'polygon-ecosystem-token', llama: 'polygon', dex: 'polygon' },
      list: coingecko('polygon-pos'),
      moralis: '0x89',
      ankr: 'polygon',
    },
  },
  {
    chainId: 43114,
    name: 'Avalanche',
    nativeSymbol: 'AVAX',
    explorer: 'https://snowtrace.io',
    fees: 'exact',
    defaultRpcs: [
      'https://api.avax.network/ext/bc/C/rpc',
      'https://avalanche-c-chain-rpc.publicnode.com',
      'https://avalanche.drpc.org',
    ],
    defaultTokens: [
      '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', // USDt
      '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', // USDC
      '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7', // WAVAX
      '0x49D5c2BdFfac6CE2BFdB6640F4F80f226bc10bAB', // WETH.e
      '0x152b9d0FdC40C096757F570A51E494bd4b943E50', // BTC.b
    ],
    defaults: defaults(['0.001', '300'], 120, '0.01', [2, 90]),
    sources: {
      prices: { coin: 'avalanche-2', llama: 'avax', dex: 'avalanche' },
      list: coingecko('avalanche'),
      moralis: '0xa86a',
      ankr: 'avalanche',
    },
  },
  {
    chainId: 204,
    name: 'opBNB',
    nativeSymbol: 'BNB',
    explorer: 'https://opbnb.bscscan.com',
    fees: 'op',
    defaultRpcs: ['https://opbnb-mainnet-rpc.bnbchain.org', 'https://opbnb-rpc.publicnode.com'],
    defaultTokens: [
      '0x9e5AAC1Ba1a2e6aEd6b32689DFcF62A509Ca96f3', // USDT
      '0x4200000000000000000000000000000000000006', // WBNB
    ],
    defaults: defaults(['0.000001', '1'], 110, '0.0002', [3, 90]),
    sources: { prices: { coin: 'binancecoin', llama: 'op_bnb', dex: 'opbnb' }, list: coingecko('opbnb') },
  },
  {
    chainId: 59144,
    name: 'Linea',
    nativeSymbol: 'ETH',
    explorer: 'https://lineascan.build',
    fees: 'exact',
    defaultRpcs: ['https://rpc.linea.build', 'https://linea-rpc.publicnode.com', 'https://linea.drpc.org'],
    defaultTokens: [
      '0x176211869cA2b568f2A7D4EE941E073a821EE1ff', // USDC
      '0xA219439258ca9da29E9Cc4cE5596924745e12B93', // USDT
      '0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f', // WETH
      '0x4AF15ec2A0BD43Db75dd04E62FAA3B8EF36b00d5', // DAI
    ],
    defaults: defaults(['0.001', '2'], 120, '0.0002', [3, 90]),
    sources: {
      prices: { coin: 'ethereum', llama: 'linea', dex: 'linea' },
      list: coingecko('linea'),
      moralis: '0xe708',
      ankr: 'linea',
    },
  },
  {
    chainId: 534352,
    name: 'Scroll',
    nativeSymbol: 'ETH',
    explorer: 'https://scrollscan.com',
    fees: 'scroll',
    defaultRpcs: ['https://rpc.scroll.io', 'https://scroll-rpc.publicnode.com', 'https://scroll.drpc.org'],
    defaultTokens: [
      '0x06eFdBFf2a14a7c8E15944D1F4A48F9F95F663A4', // USDC
      '0xf55BEC9cafDbE8730f096Aa55dad6D22d44099Df', // USDT
      '0x5300000000000000000000000000000000000004', // WETH
      '0xcA77eB3fEFe3725Dc33bccB54eDEFc3D9f764f97', // DAI
    ],
    defaults: defaults(['0.000001', '1'], 120, '0.0002', [3, 120]),
    sources: { prices: { coin: 'ethereum', llama: 'scroll', dex: 'scroll' }, list: coingecko('scroll'), ankr: 'scroll' },
  },
  {
    chainId: 100,
    name: 'Gnosis',
    nativeSymbol: 'XDAI',
    explorer: 'https://gnosisscan.io',
    fees: 'exact',
    defaultRpcs: ['https://rpc.gnosischain.com', 'https://gnosis-rpc.publicnode.com', 'https://gnosis.drpc.org'],
    defaultTokens: [
      '0x2a22f9c3b484c3629090FeED35F17Ff8F88f76F0', // USDC.e
      '0xDDAfbb505ad214D7b80b1f830fcCc89B60fb7A83', // USDC
      '0x4ECaBa5870353805a9F068101A40E0f32ed605C6', // USDT
      '0xe91D153E0b41518A2Ce8Dd3D7944Fa863463a97d', // WXDAI
      '0x6A023CCd1ff6F2045C3309768eAd9E68F978f6e1', // WETH
      '0x9C58BAcC331c9aa871AFD802DB6379a98e80CEdb', // GNO
    ],
    defaults: defaults(['0.001', '20'], 120, '0.01', [3, 120]),
    sources: {
      prices: { coin: 'xdai', llama: 'xdai', dex: 'gnosischain' },
      list: coingecko('xdai'),
      moralis: '0x64',
      ankr: 'gnosis',
    },
  },
  {
    chainId: 42220,
    name: 'Celo',
    nativeSymbol: 'CELO',
    explorer: 'https://celoscan.io',
    fees: 'op',
    defaultRpcs: ['https://forno.celo.org', 'https://celo-rpc.publicnode.com', 'https://celo.drpc.org'],
    defaultTokens: [
      '0xcebA9300f2b948710d2653dD7B07f33A8B32118C', // USDC
      '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e', // USDT
      '0x765DE816845861e75A25fCA122bb6898B8B1282a', // USDm (cUSD)
    ],
    defaults: defaults(['1', '2000'], 120, '0.1', [3, 90]),
    sources: { prices: { coin: 'celo', llama: 'celo', dex: 'celo' }, list: coingecko('celo') },
  },
  {
    chainId: 146,
    name: 'Sonic',
    nativeSymbol: 'S',
    explorer: 'https://sonicscan.org',
    fees: 'exact',
    defaultRpcs: ['https://rpc.soniclabs.com', 'https://sonic-rpc.publicnode.com', 'https://sonic.drpc.org'],
    defaultTokens: [
      '0x29219dd400f2Bf60E5a23d13Be72B486D4038894', // USDC
      '0x6047828dc181963ba44974801FF68e538dA5eaF9', // USDT
      '0x039e2fB66102314Ce7b64Ce5Ce3E5183bc94aD38', // wS
      '0x50c42dEAcD8Fc9773493ED674b675bE577f2634b', // WETH
    ],
    defaults: defaults(['1', '1000'], 110, '0.1', [3, 90]),
    sources: { prices: { coin: 'sonic-3', llama: 'sonic', dex: 'sonic' }, list: coingecko('sonic') },
  },
  {
    chainId: 97,
    name: 'BNB Smart Chain Testnet',
    nativeSymbol: 'tBNB',
    explorer: 'https://testnet.bscscan.com',
    isTest: true,
    fees: 'exact',
    defaultRpcs: ['https://bsc-testnet-dataseed.bnbchain.org', 'https://bsc-testnet.drpc.org'],
    defaultTokens: [
      '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd', // USDT testnet
      '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd', // WBNB testnet
    ],
    defaults: defaults(['0.05', '5'], 110, '0.001', [3, 90]),
    sources: { moralis: 'bsc testnet' },
  },
  {
    chainId: 11155111,
    name: 'Ethereum Sepolia',
    nativeSymbol: 'ETH',
    explorer: 'https://sepolia.etherscan.io',
    isTest: true,
    fees: 'exact',
    defaultRpcs: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.drpc.org'],
    defaultTokens: [
      '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', // USDC
      '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14', // WETH
      '0x779877A7B0D9E8603169DdbD7836e478b4624789', // LINK
    ],
    defaults: defaults(['0.000000001', '200'], 130, '0.001', [2, 180]),
    sources: { moralis: '0xaa36a7' },
  },
];

const complete = (n: BuiltIn): NetworkDef => ({ ...n, isTest: n.isTest ?? false, custom: false });

/** Networks with real assets that come with the app. The first one is selected on the first start. */
export const MAIN_CHAINS: readonly ChainId[] = BUILT_IN.filter((n) => !n.isTest).map((n) => n.chainId);

function localNetwork(url: string): NetworkDef {
  return complete({
    chainId: 31337,
    name: 'Local simulated chain',
    nativeSymbol: 'BNB',
    explorer: null,
    isTest: true,
    fees: 'exact',
    defaultRpcs: [url],
    defaultTokens: [],
    defaults: defaults(['0.05', '5'], 110, '0.001', [3, 90]),
    sources: {},
  });
}

export function buildNetworks(localRpcUrl: string | null): Map<ChainId, NetworkDef> {
  const map = new Map(BUILT_IN.map((n) => [n.chainId, complete(n)]));
  if (localRpcUrl) map.set(31337, localNetwork(localRpcUrl));
  return map;
}

/**
 * Contracts that show the network's own coin as if it were a token. Moving "all tokens" there would also move the coin
 * needed for the fee, so they are never listed and cannot be added.
 */
const COIN_AS_TOKEN: readonly [chainId: ChainId | null, address: string][] = [
  [137, '0x0000000000000000000000000000000000001010'],
  [42220, '0x471EcE3750Da237f93B8E339c536989b8978a438'],
  [null, '0xDeadDeAddeAddEAddeadDEaDDEAdDeaDDeAD0000'],
  [null, '0x000000000000000000000000000000000000800A'],
];

export const isCoinAsToken = (chainId: ChainId, address: string): boolean =>
  COIN_AS_TOKEN.some(([id, a]) => (id === null || id === chainId) && a.toLowerCase() === address.toLowerCase());
