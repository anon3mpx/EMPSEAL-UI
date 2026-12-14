import { Address, erc20Abi, formatUnits, parseGwei } from "viem";
import {
  readContract,
  writeContract,
  waitForTransactionReceipt,
} from "@wagmi/core";
import { toast } from "./toastHelper";
import { SwapStatus, TradeInfo } from "./types/interface";
import { WPLS } from "./abis/wplsABI";
import { WETHW } from "./abis/wethwABI";
import { WSONIC } from "./abis/wsonicABI";
import { WETH } from "./abis/wethBaseABI";
import { WSEI } from "./abis/wseiABI";
import { WBERA } from "./abis/wberaABI";
import { WRBTC } from "./abis/wrbtcABI";
import { WBNB } from "./abis/wbnbABI";
import { WMON } from "./abis/wmonABI";
import { WPOL } from "./abis/wpolABI";
import { WAVAX } from "./abis/wavaxABI";
import { WHYPE } from "./abis/whypeABI";
import { config } from "../Wagmi/config";
import {
  ETHW_ROUTER_ABI,
  PLS_ROUTER_ABI,
  SONIC_ROUTER_ABI,
  BASECHAIN_ROUTER_ABI,
  SEI_ROUTER_ABI,
  BERA_ROUTER_ABI,
  ROOTSTOCK_ROUTER_ABI,
  BSC_ROUTER_ABI,
  MONAD_ROUTER_ABI,
  ARBITRUM_ROUTER_ABI,
  OPTIMISM_ROUTER_ABI,
  POLYGON_ROUTER_ABI,
  AVALANCHE_ROUTER_ABI,
  HYPEREVM_ROUTER_ABI,
  ROBINHOOD_ROUTER_ABI,
  ELYSIUM_ROUTER_ABI,
  ARC_ROUTER_ABI,
  CRONOS_ROUTER_ABI,
} from "./abis/empSealRouterAbi";
import Tokens from "../pages/tokenList.json";
import { convertToBigInt } from "./utils";
import { getChainConfig } from "./getChainConfig";

// Chain-specific router function names
const ROUTER_FUNCTION_NAMES = {
  // Pulsechain (default)
  369: {
    swapFromNative: "swapNoSplitFromPLS",
    swapToNative: "swapNoSplitToPLS",
    swapWithPermit: "swapNoSplitToPLSWithPermit"
  },
  // ETHW
  10001: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Sonic
  146: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Base
  8453: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Sei
  1329: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Berachain
  80094: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Rootstock
  30: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // BSC
  56: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Monad  
  143: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Arbitrum
  42161: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Optimism
  10: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // HyperEVM
  999: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Avalanche  
   43114: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Polygon
  137: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Robinhood
  4663: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Elysium
  99901: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Arc (native swaps revert: the router has no wrapper)
  5042: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  },
  // Cronos
  25: {
    swapFromNative: "swapNoSplitFromETH",
    swapToNative: "swapNoSplitToETH",
    swapWithPermit: "swapNoSplitToETHWithPermit"
  }
} as const;

// Create a union type of all possible function names
type RouterFunctionNames = typeof ROUTER_FUNCTION_NAMES[369] | typeof ROUTER_FUNCTION_NAMES[10001] | typeof ROUTER_FUNCTION_NAMES[146];

// Extend the ABI type to include both ETH and PLS function names
type ExtendedRouterABI = typeof ETHW_ROUTER_ABI & typeof SONIC_ROUTER_ABI & typeof PLS_ROUTER_ABI & {
  [K in keyof RouterFunctionNames]: typeof ETHW_ROUTER_ABI[0] | typeof SONIC_ROUTER_ABI[0] | typeof PLS_ROUTER_ABI[0];
};

// Get the wrapped token ABI based on chain ID
const getWrappedTokenABI = (chainId: number) => {
  switch (chainId) {
    case 10001: // ETHW
      return WETHW;
    case 146: // Sonic
      return WSONIC;
    case 8453: // Base
      return WETH;
    case 1329: // Sei
      return WSEI;
    case 80094: // Berachain
      return WBERA;
    case 30: // Rootstock
      return WRBTC;
    case 56: // BSC
      return WBNB;
    case 143: // Monad
      return WMON;
    case 42161: // Arbitrum
      return WETH;
    case 10: // Optimism
      return WETH;
    case 137: // Polygon
      return WPOL;
    case 43114: // Avalanche
      return WAVAX;
    case 999: // HyperEVM
      return WHYPE;
    case 4663: // Robinhood
      return WETH;
    case 99901: // Elysium
      return WHYPE;
    case 5042: // Arc (no wrapped native; never used)
      return WETH;
    case 25: // Cronos (WCRO is a standard WETH9)
      return WETH;
    case 369: // Pulsechain
    default:
      return WPLS;
  }
};

const getCurrentChainConfig = (chainId: number) => {
  return getChainConfig(chainId);
};

const getRouterABI = (chainId: number) => {
  switch (chainId) {
    case 10001: // ETHW
      return ETHW_ROUTER_ABI;
    case 146: // Sonic
      return SONIC_ROUTER_ABI;
    case 8453: // Base
      return BASECHAIN_ROUTER_ABI;
    case 1329: // Sei
      return SEI_ROUTER_ABI;
    case 80094: // Berachain
      return BERA_ROUTER_ABI;
    case 30: // Rootstock
      return ROOTSTOCK_ROUTER_ABI;
    case 56: // BSC
      return BSC_ROUTER_ABI;
    case 143: // Monad
      return MONAD_ROUTER_ABI;
    case 42161: // Arbitrum
      return ARBITRUM_ROUTER_ABI;
    case 10: // Optimism
      return OPTIMISM_ROUTER_ABI;
    case 137: // Polygon
      return POLYGON_ROUTER_ABI;
    case 43114: // Avalanche
      return AVALANCHE_ROUTER_ABI;
    case 999: // HyperEVM
      return HYPEREVM_ROUTER_ABI;
    case 4663: // Robinhood
      return ROBINHOOD_ROUTER_ABI;
    case 99901: // Elysium
      return ELYSIUM_ROUTER_ABI;
    case 5042: // Arc
      return ARC_ROUTER_ABI;
    case 25: // Cronos
      return CRONOS_ROUTER_ABI;
    case 369: // Pulsechain
    default:
      return PLS_ROUTER_ABI;
  }
};

const getRouterFunctionName = (chainId: number, functionType: keyof RouterFunctionNames) => {
  return ROUTER_FUNCTION_NAMES[chainId as keyof typeof ROUTER_FUNCTION_NAMES]?.[functionType] ||
    ROUTER_FUNCTION_NAMES[369][functionType]; // Default to Pulsechain if chain not found
};

export const EMPTY_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

const normalizeAddress = (address?: string | null) => address?.toLowerCase() ?? "";
const isSameAddress = (a?: string | null, b?: string | null) =>
  normalizeAddress(a) === normalizeAddress(b);

export const checkAllowance = async (chainId: number, tokenInAddress: string, userAddress: Address) => {
  try {
    const { routerAddress } = getCurrentChainConfig(chainId);
    let result = await readContract(config, {
      abi: erc20Abi,
      address: tokenInAddress as Address,
      chainId,
      functionName: "allowance",
      args: [userAddress, routerAddress],
    });
    return {
      success: true,
      data: result,
    };
  } catch (e: any) {
    throw e;
  }
};

export const callApprove = async (chainId: number, tokenInAddress: string, amountIn: bigint) => {
  try {
    const { routerAddress } = getCurrentChainConfig(chainId);
    let result = await writeContract(config, {
      abi: erc20Abi,
      address: tokenInAddress as Address,
      chainId,
      functionName: "approve",
      args: [routerAddress, amountIn],
    });
    await waitForTransaction(result, chainId);
    return {
      success: true,
      data: result,
    };
  } catch (e: any) {
    throw e;
  }
};

const swapFromEth = async (chainId: number, tradeInfo: TradeInfo, userAddress: Address, protocolFee: number) => {
  try {
    const { routerAddress } = getCurrentChainConfig(chainId);
    const routerABI = getRouterABI(chainId);
    let result = await writeContract(config, {
      abi: routerABI,
      address: routerAddress,
      chainId,
      functionName: chainId === 369 ? "swapNoSplitFromPLS" : "swapNoSplitFromETH",
      args: [
        {
          adapters: tradeInfo.adapters,
          amountIn: tradeInfo.amountIn,
          amountOut: tradeInfo.amountOut,
          path: tradeInfo.path,
        },
        userAddress,
        BigInt(protocolFee.toString()),
      ],
      value: tradeInfo.amountIn,
    });
    await waitForTransaction(result, chainId);
    return {
      success: true,
      data: result,
    };
  } catch (e: any) {
    console.log("error", e);
    throw e;
  }
};

const swapToEth = async (chainId: number, tradeInfo: TradeInfo, userAddress: Address, protocolFee: number) => {
  try {
    const { routerAddress } = getCurrentChainConfig(chainId);
    const routerABI = getRouterABI(chainId);
    let result = await writeContract(config, {
      abi: routerABI,
      address: routerAddress,
      chainId,
      functionName: chainId === 369 ? "swapNoSplitToPLS" : "swapNoSplitToETH",
      args: [
        {
          adapters: tradeInfo.adapters,
          amountIn: tradeInfo.amountIn,
          amountOut: tradeInfo.amountOut,
          path: tradeInfo.path,
        },
        userAddress,
        BigInt(protocolFee.toString()),
      ],
    });
    await waitForTransaction(result, chainId);
    return {
      success: true,
      data: result,
    };
  } catch (e: any) {
    throw e;
  }
};

const swapNoSplitToEth = async (chainId: number, tradeInfo: TradeInfo, userAddress: Address) => {
  try {
    const { wethAddress } = getCurrentChainConfig(chainId);
    const wrappedTokenABI = getWrappedTokenABI(chainId);
    let result = await writeContract(config, {
      abi: wrappedTokenABI,
      address: wethAddress,
      chainId,
      functionName: "withdraw",
      args: [tradeInfo.amountIn],
    });
    await waitForTransaction(result, chainId);
    return {
      success: true,
      data: result,
    };
  } catch (e: any) {
    throw e;
  }
};

const swapNoSplitFromEth = async (
  chainId: number,
  tradeInfo: TradeInfo,
  userAddress: Address
) => {
  try {
    const { wethAddress } = getCurrentChainConfig(chainId);
    const wrappedTokenABI = getWrappedTokenABI(chainId);
    let result = await writeContract(config, {
      abi: wrappedTokenABI,
      address: wethAddress,
      chainId,
      functionName: "deposit",
      args: [],
      value: tradeInfo.amountIn,
    });
    await waitForTransaction(result, chainId);
    return {
      success: true,
      data: result,
    };
  } catch (e: any) {
    throw e;
  }
};

const swap = async (chainId: number, tradeInfo: TradeInfo, userAddress: Address, protocolFee: number) => {
  try {
    const { routerAddress } = getCurrentChainConfig(chainId);
    const routerABI = getRouterABI(chainId);
    let result = await writeContract(config, {
      abi: routerABI,
      address: routerAddress,
      chainId,
      functionName: "swapNoSplit",
      args: [
        {
          adapters: tradeInfo.adapters,
          amountIn: tradeInfo.amountIn,
          // amountOut: BigInt("0"),
          amountOut: tradeInfo.amountOut,
          // amounts[tradeInfo.amounts.length - 1],
          // amountOut: (tradeInfo.amountOut * BigInt(10)) / BigInt(10000),
          path: tradeInfo.path,
        },
        userAddress,
        BigInt(protocolFee.toString()),
      ],
    });
    await waitForTransaction(result, chainId);
    return {
      success: true,
      data: result,
    };
  } catch (e: any) {
    throw e;
  }
};

const waitForTransaction = async (hash: Address, chainId: number) => {
  try {
    const transactionReceipt = await waitForTransactionReceipt(config, {
      chainId,
      confirmations: 2,
      hash,
    });
    if (transactionReceipt.status === "success") {
      return {
        success: true,
        data: transactionReceipt,
      };
    }
    throw transactionReceipt.status;
  } catch (e: any) {
    throw e;
  }
};

export const swapTokens = async (
  setStatus: (status: SwapStatus) => void,
  setSwapHash: (hash: string) => void,
  tokenInAddress: Address,
  tokenOutAddress: Address,
  userAddress: Address,
  tradeInfo: TradeInfo,
  chainId: number,
  protocolFee: number = 28,
) => {
  try {
    const { wethAddress } = getCurrentChainConfig(chainId);
    const isTokenInNative = isSameAddress(tokenInAddress, EMPTY_ADDRESS);
    const isTokenOutNative = isSameAddress(tokenOutAddress, EMPTY_ADDRESS);
    const isTokenInWrapped = isSameAddress(tokenInAddress, wethAddress);
    const isTokenOutWrapped = isSameAddress(tokenOutAddress, wethAddress);

    const defaultResponse = {
      success: false,
      data: EMPTY_ADDRESS,
    };
    let swapResponse = defaultResponse;
    if (isTokenInNative && isTokenOutWrapped) {
      swapResponse = await swapNoSplitFromEth(chainId, tradeInfo, userAddress);
    } else if (isTokenInWrapped && isTokenOutNative) {
      swapResponse = await swapNoSplitToEth(chainId, tradeInfo, userAddress);
    } else if (isTokenInNative) {
      swapResponse = await swapFromEth(chainId, tradeInfo, userAddress, protocolFee);
    } else if (isTokenOutNative) {
      swapResponse = await swapToEth(chainId, tradeInfo, userAddress, protocolFee);
    } else {
      swapResponse = await swap(chainId, tradeInfo, userAddress, protocolFee);
    }
    setStatus("SWAPPED");
    setSwapHash(swapResponse.data);
    toast.success("Transaction Successful");
    return swapResponse;
  } catch (error) {
    const errorMessage = [
      error?.message,
      error?.shortMessage,
      error?.reason,
      error?.info?.error?.message,
    ]
      .filter(Boolean)
      .join(" ");
    if (
      errorMessage.includes("EmpsealRouter: Insufficient output amount") ||
      errorMessage.includes("Insufficient amountOut")
    ) {
      setStatus("ERROR");
      toast.error("Minimum output is no longer available. Refresh the quote or increase slippage, then retry.");
    } else {
      setStatus("ERROR");
      toast.error("Transaction rejected");
    }
    throw error;
  }
};
