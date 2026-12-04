// EMPX's own mainnet deployment, as a reviewed static copy: the plan names a router, a Permit2, rails and settlers, and the page believes none
// of them unless they are listed here (mirrors the server verifier's registry, ruflo empx-core packages/verify registry.ts).
// Source: ruflo empx-core/config/deployments.mainnet.json, profileRevision d1ae9dd (generated 2026-12-01); wrappedNative from
// empx-core/server/packages/chain-profile/src/native.ts. Update by hand, with review,
// whenever that file changes: a stale copy refuses routes rather than accepting the wrong contracts.

export type EmpxContractRail = "cctp" | "ccip" | "layerzero";

export interface EmpxChainDeployment {
  chainId: number;
  router: string;
  permit2: string;
  /** `permit2`: the user signs a Permit2 witness; `allowance`: a plain Order in the router's own domain. */
  mode: "permit2" | "allowance";
  feeRecipient: string;
  /** Canonical wrapped native token: a native-ETH order wraps into it first (chain-profile native.ts). */
  wrappedNative: string;
  rails: Readonly<Record<EmpxContractRail, { rail: string; settler: string }>>;
  /** EMPX aggregator: the only contract a provider plan's source swap may call (`aggregator` in deployments.mainnet.json). */
  aggregator: string;
}

const ROUTER = "0x848dE3C533f70E24a5d6E637B1f7f995228E704F";
const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const FEE_RECIPIENT = "0x9A611d7a2dc613661213Ea9D1163285f450c495B";
const RAILS: EmpxChainDeployment["rails"] = {
  cctp: { rail: "0x07989D8A8f1B2555b18d3657d84cFFaC361f731E", settler: "0x65d055fBAD2F19BEDf78b6fc95f82851BAeb1417" },
  ccip: { rail: "0x1Ea2EcF43aEDA18Ceb9633ED712D4A5747a95E43", settler: "0xe2fC27Bc817209060328D477Ac4796b070E9D111" },
  layerzero: { rail: "0xCd3d6236DD407437631BEe426219e49B4DBBfBf5", settler: "0xE7E60c405fA983ef95Aa4246043DE61dAFa8924D" },
};

/**
 * EMPX aggregator on every chain that has one, as the server's source-swap verifier pins them (ruflo
 * empx-core/server/packages/chain-profile/src/network.json `aggregator`, d1ae9dd). A provider plan may swap the input
 * here first on any of these chains, not only on the three with EMPX contracts.
 */
export const EMPX_AGGREGATORS: Readonly<Record<number, string>> = {
  10: "0xf6D94cdeB216669f14E4d7495DbF4c6352f9fE4B",
  56: "0x7b9637C7c8Aa45B679eEdBb4b680642410322df1",
  137: "0x9a64E7a18f5A9edcE3A3728B2C12643FA0cee26B",
  143: "0x867c1fd9341DEC12e4B779C35D7b7C475316b334",
  146: "0xd8016e376e15b20Fc321a37fD69DC42cfDf951Bb",
  999: "0xd3c8153351df63287cCD042ba75f6Be2583d939E",
  1329: "0xb0e99628d884b3f45a312BCFD7A2505Cd711b657",
  8453: "0x5c4dAE2A570aD8b87aD85CEb6C6D56D274636dd3",
  42161: "0x6A061aAfd032e6D4662204fb459110D786498E3e",
  43114: "0xf4e53aAe1D9f27851B03842007D0a8a023317cD2",
  80094: "0x365Ac3b1aB01e34339E3Ff1d94934bFEcB7933e0",
};

export const EMPX_DEPLOYMENTS: Readonly<Record<number, EmpxChainDeployment>> = {
  10: { chainId: 10, router: ROUTER, permit2: PERMIT2, mode: "permit2", feeRecipient: FEE_RECIPIENT, wrappedNative: "0x4200000000000000000000000000000000000006", rails: RAILS, aggregator: EMPX_AGGREGATORS[10]! },
  8453: { chainId: 8453, router: ROUTER, permit2: PERMIT2, mode: "permit2", feeRecipient: FEE_RECIPIENT, wrappedNative: "0x4200000000000000000000000000000000000006", rails: RAILS, aggregator: EMPX_AGGREGATORS[8453]! },
  42161: { chainId: 42161, router: ROUTER, permit2: PERMIT2, mode: "permit2", feeRecipient: FEE_RECIPIENT, wrappedNative: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", rails: RAILS, aggregator: EMPX_AGGREGATORS[42161]! },
};

export const PERMIT2_ADDRESS = PERMIT2;

/**
 * Canonical Uniswap Universal Router V2 addresses per EVM chain (mirrors backend chain-profile `directDex.json`).
 * Used for in-house DirectDex (Uniswap V2/V3/V4) swaps on chains without an EMPX aggregator (e.g. Ethereum, Unichain).
 */
export const DIRECT_DEX_ROUTERS: Readonly<Record<number, string>> = {
  1: "0x66a9893cc07d91d95644aedd05d03f95e1dba8af",
  10: "0x851116d9223fabed8e56c0e6b8ad0c31d98b3507",
  56: "0x1906c1d672b88cd1b9ac7593301ca990f94eae07",
  130: "0xef740bf23acae26f6492b10de645d6b98dc8eaf3",
  137: "0x1095692a6237d83c6a72f3f5efedb9a670c49223",
  8453: "0x6ff5693b99212da76ad316178a184ab56d299b43",
  42161: "0xa51afafe0263b40edaef0df8781ea9aa03e381a3",
  43114: "0x94b75331ae8d42c1b61065089b7d48fe14aa73b7",
};

/** Canonical wrapped native token per EVM chain for native-in/out swap verification. */
export const WRAPPED_NATIVE: Readonly<Record<number, string>> = {
  1: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
  10: "0x4200000000000000000000000000000000000006",
  56: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
  130: "0x4200000000000000000000000000000000000006",
  137: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270",
  8453: "0x4200000000000000000000000000000000000006",
  42161: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
  43114: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
};

/** EIP-712 domain names the router and Permit2 declare (`EIP712("EMPX Router", "2")`). */
export const ROUTER_DOMAIN = { name: "EMPX Router", version: "2" } as const;
export const PERMIT2_DOMAIN_NAME = "Permit2";
