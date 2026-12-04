// @vitest-environment node
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { encodeAbiParameters, encodeFunctionData, parseAbi, parseAbiParameters } from "viem";
import { describe, expect, it, vi } from "vitest";
import { NON_EVM_CHAIN_IDS } from "@/lib/wallet/chainKind";
import { v2Tokens } from "./assets";
import type { CrossV2Client } from "./client";
import { DIRECT_DEX_ROUTERS, EMPX_DEPLOYMENTS, WRAPPED_NATIVE } from "./deployments";
import { performSolanaSteps } from "./executeSolana";
import { checkTwoHop } from "./journeyCheck";
import { checkPlan, planHashOf } from "./planCheck";
import { requiredWallets } from "./requiredWallets";
import type { TwoHopQuote, WirePlan, WireStep } from "./types";
import { NOW, SENDER } from "./v2Fixtures";
import { railDisplayName } from "./widgetView";

const SOL_CAIP2 = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const SOL_USDC = `${SOL_CAIP2}/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`;
const SOL_JUP = `${SOL_CAIP2}/token:JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN`;
const ETH_NATIVE = "eip155:1/slip44:60";
const ETH_USDC = "eip155:1/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const BASE_NATIVE = "eip155:8453/slip44:60";
const BASE_USDC = "eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const FEE_RECIPIENT = "0x9A611d7a2dc613661213Ea9D1163285f450c495B";
const ZERO = "0x0000000000000000000000000000000000000000" as const;

const SWAP_ETH_ABI = parseAbi([
  "function swapNoSplitFromETH((uint256 amountIn, uint256 amountOut, address[] path, address[] adapters) _trade, address _to, uint256 _fee) payable",
]);
const UR_ABI = parseAbi([
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
]);

function seal(plan: Omit<WirePlan, "hash">): WirePlan {
  const full = { ...plan, hash: "" } as WirePlan;
  full.hash = planHashOf(full);
  return full;
}

function makeSolanaTxBase64(payer: PublicKey): string {
  const tx = new VersionedTransaction(
    new TransactionMessage({
      payerKey: payer,
      recentBlockhash: PublicKey.default.toBase58(),
      instructions: [],
    }).compileToV0Message(),
  );
  return Buffer.from(tx.serialize()).toString("base64");
}

describe("EMPSEAL-UI V2 coverage extensions", () => {
  it("exposes curated verified Solana tokens (SOL, USDC, USDT, JitoSOL, JUP, BONK, WIF, PYUSD, cbBTC, WETH)", () => {
    const tokens = v2Tokens(NON_EVM_CHAIN_IDS.SOL);
    expect(tokens.length).toBeGreaterThanOrEqual(70);
    expect(tokens[0]?.ticker).toBe("SOL");
    expect(tokens[1]?.ticker).toBe("USDC");
    const tickers = new Set(tokens.map((t) => t.ticker));
    for (const sym of ["USDT", "PYUSD", "JitoSOL", "JUP", "BONK", "WIF", "cbBTC", "WETH"]) {
      expect(tickers.has(sym)).toBe(true);
    }
  });

  it("displays human-friendly labels for cctp-direct, direct-dex, and empseal rails", () => {
    expect(railDisplayName("cctp-direct")).toBe("CCTP Direct");
    expect(railDisplayName("direct-dex")).toBe("Uniswap V4/V3");
    expect(railDisplayName("empseal")).toBe("EMPX Aggregator");
  });

  it("accepts a 1-step native-in Empseal swap (swapNoSplitFromETH) without an approve step", () => {
    const agg = EMPX_DEPLOYMENTS[8453]!.aggregator;
    const weth = WRAPPED_NATIVE[8453]!;
    const data = encodeFunctionData({
      abi: SWAP_ETH_ABI,
      functionName: "swapNoSplitFromETH",
      args: [
        {
          amountIn: 1_000_000_000_000_000_000n,
          amountOut: 2_950_000_000n,
          path: [weth as `0x${string}`, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"],
          adapters: ["0x6666666666666666666666666666666666666666"],
        },
        SENDER as `0x${string}`,
        10n,
      ],
    });
    const plan = seal({
      schemaVersion: 1,
      version: 1,
      id: "plan-empseal-eth",
      expiresAt: NOW + 600,
      journey: {
        from: { asset: BASE_NATIVE, amount: "1000000000000000000", decimals: 18 },
        toAsset: BASE_USDC,
        sender: SENDER,
        recipient: SENDER,
      },
      compiled: { rail: "empseal", shape: "C" },
      amounts: {
        quoted: { asset: BASE_USDC, amount: "3000000000", decimals: 6 },
        minimum: { asset: BASE_USDC, amount: "2950000000", decimals: 6 },
      },
      delivers: { asset: BASE_USDC, minAmount: "2950000000", isRequested: true },
      guarantee: { tier: 1, assumptions: ["dex-liquidity"], settlementGuarantee: "contract", output: "firm_minimum" },
      steps: [
        {
          id: "source-swap",
          dependsOn: [],
          walletMode: "evm-signer",
          expiresAt: NOW + 600,
          readiness: "executable",
          type: "tx",
          chain: "eip155:8453",
          to: agg,
          data,
          value: "1000000000000000000",
        },
      ],
      valueLegs: [
        {
          leg: "source_swap",
          input: { asset: BASE_NATIVE, amount: "1000000000000000000", decimals: 18 },
          output: { asset: BASE_USDC, amount: "3000000000", decimals: 6 },
        },
      ],
      verify: { allowedTargets: [agg], allowedSpenders: [], expectedRecipient: SENDER },
      fees: { maxTotalBps: 10, breakdown: [] },
    });
    const res = checkPlan(plan, {
      fromAsset: BASE_NATIVE,
      amount: "1000000000000000000",
      toAsset: BASE_USDC,
      sender: SENDER,
      recipient: SENDER,
      now: NOW,
    });
    expect(res).toMatchObject({ ok: true, problems: [] });
  });

  it("verifies a DirectDex Uniswap V4 native-in swap with PAY_PORTION + SWEEP and rejects non-zero hooks", () => {
    const router = DIRECT_DEX_ROUTERS[1]!;
    const buildDirectDexV4 = (hooks: `0x${string}`) => {
      const swapParam = encodeAbiParameters(
        parseAbiParameters(
          "( (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData )",
        ),
        [
          {
            poolKey: {
              currency0: ZERO,
              currency1: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
              fee: 500,
              tickSpacing: 10,
              hooks,
            },
            zeroForOne: true,
            amountIn: 1_000_000_000_000_000_000n,
            amountOutMinimum: 2_980_000_000n,
            hookData: "0x",
          },
        ],
      );
      const settleParam = encodeAbiParameters(parseAbiParameters("address, uint256"), [ZERO, 1_000_000_000_000_000_000n]);
      const takeParam = encodeAbiParameters(parseAbiParameters("address, uint256"), [
        "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        2_980_000_000n,
      ]);
      const v4Input = encodeAbiParameters(parseAbiParameters("bytes, bytes[]"), ["0x060c0f", [swapParam, settleParam, takeParam]]);
      const payPortion = encodeAbiParameters(parseAbiParameters("address, address, uint256"), [
        "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        FEE_RECIPIENT as `0x${string}`,
        30n,
      ]);
      const sweep = encodeAbiParameters(parseAbiParameters("address, address, uint256"), [
        "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        SENDER as `0x${string}`,
        2_970_000_000n,
      ]);
      const data = encodeFunctionData({
        abi: UR_ABI,
        functionName: "execute",
        args: ["0x100604", [v4Input, payPortion, sweep], BigInt(NOW + 600)],
      });
      return seal({
        schemaVersion: 1,
        version: 1,
        id: "plan-direct-dex-v4",
        expiresAt: NOW + 600,
        journey: {
          from: { asset: ETH_NATIVE, amount: "1000000000000000000", decimals: 18 },
          toAsset: ETH_USDC,
          sender: SENDER,
          recipient: SENDER,
        },
        compiled: { rail: "direct-dex", shape: "C" },
        amounts: {
          quoted: { asset: ETH_USDC, amount: "2991000000", decimals: 6 },
          minimum: { asset: ETH_USDC, amount: "2970000000", decimals: 6 },
        },
        delivers: { asset: ETH_USDC, minAmount: "2970000000", isRequested: true },
        guarantee: { tier: 1, assumptions: ["dex-liquidity"], settlementGuarantee: "contract", output: "firm_minimum" },
        steps: [
          {
            id: "source-swap",
            dependsOn: [],
            walletMode: "evm-signer",
            expiresAt: NOW + 600,
            readiness: "executable",
            type: "tx",
            chain: "eip155:1",
            to: router,
            data,
            value: "1000000000000000000",
          },
        ],
        valueLegs: [
          {
            leg: "source_swap",
            input: { asset: ETH_NATIVE, amount: "1000000000000000000", decimals: 18 },
            output: { asset: ETH_USDC, amount: "2991000000", decimals: 6 },
          },
        ],
        verify: { allowedTargets: [router], allowedSpenders: [], expectedRecipient: SENDER },
        fees: { maxTotalBps: 30, feeRecipient: FEE_RECIPIENT, breakdown: [] },
      });
    };

    const ok = checkPlan(buildDirectDexV4(ZERO), {
      fromAsset: ETH_NATIVE,
      amount: "1000000000000000000",
      toAsset: ETH_USDC,
      sender: SENDER,
      recipient: SENDER,
      now: NOW,
    });
    expect(ok).toMatchObject({ ok: true, problems: [] });

    const bad = checkPlan(buildDirectDexV4("0x9999999999999999999999999999999999999999"), {
      fromAsset: ETH_NATIVE,
      amount: "1000000000000000000",
      toAsset: ETH_USDC,
      sender: SENDER,
      recipient: SENDER,
      now: NOW,
    });
    expect(bad.ok).toBe(false);
    expect(bad.problems.join("; ")).toMatch(/unapproved Uniswap V4 hook/);
  });

  it("verifies and executes a 2-step sequential Solana plan (sol-source Jupiter + cctp-from-solana burn)", async () => {
    const kp = Keypair.generate();
    const solSender = kp.publicKey.toBase58();
    const tx1 = makeSolanaTxBase64(kp.publicKey);
    const tx2 = makeSolanaTxBase64(kp.publicKey);
    const plan = seal({
      schemaVersion: 1,
      version: 1,
      id: "plan-sol-2step",
      expiresAt: NOW + 600,
      journey: {
        from: { asset: SOL_JUP, amount: "50000000", decimals: 6 },
        toAsset: BASE_USDC,
        sender: solSender,
        recipient: SENDER,
      },
      compiled: { rail: "cctp-from-solana", shape: "C" },
      amounts: {
        quoted: { asset: BASE_USDC, amount: "49000000", decimals: 6 },
        minimum: { asset: BASE_USDC, amount: "48500000", decimals: 6 },
      },
      delivers: { asset: BASE_USDC, minAmount: "48500000", isRequested: true },
      guarantee: { tier: 2, assumptions: ["circle-attestation", "solver-fill"], settlementGuarantee: "provider", output: "firm_minimum" },
      steps: [
        {
          id: "sol-source-sign-swap",
          dependsOn: [],
          walletMode: "solana-signer",
          expiresAt: NOW + 600,
          readiness: "executable",
          type: "native_tx",
          chain: SOL_CAIP2,
          format: "solana-versioned-tx",
          payload: tx1,
          submitVia: { kind: "jupiter-execute", requestId: "req-1" },
        },
        {
          id: "burn",
          dependsOn: ["sol-source-sign-swap"],
          walletMode: "solana-signer",
          expiresAt: NOW + 600,
          readiness: "executable",
          type: "native_tx",
          chain: SOL_CAIP2,
          format: "solana-versioned-tx",
          payload: tx2,
          submitVia: { kind: "rpc" },
        },
        {
          id: "wait",
          dependsOn: ["burn"],
          walletMode: "server",
          expiresAt: NOW + 600,
          readiness: "informational",
          type: "wait",
          until: "delivered",
        } as WireStep,
      ],
      verify: { allowedTargets: [], allowedSpenders: [], expectedRecipient: SENDER },
      fees: { maxTotalBps: 50, breakdown: [] },
    });

    const checked = checkPlan(plan, {
      fromAsset: SOL_JUP,
      amount: "50000000",
      toAsset: BASE_USDC,
      sender: solSender,
      recipient: SENDER,
      now: NOW,
    });
    expect(checked).toMatchObject({ ok: true, problems: [] });

    const submitSolana = vi
      .fn()
      .mockResolvedValueOnce({ signature: "sig-step-1", replayed: false })
      .mockResolvedValueOnce({ signature: "sig-step-2", replayed: false });
    const fakeClient = { submitSolana } as unknown as CrossV2Client;
    const signTransaction = vi.fn().mockImplementation(async (p: string) => p);
    const res = await performSolanaSteps(fakeClient, "intent-1", plan, NON_EVM_CHAIN_IDS.SOL, {
      sender: solSender,
      solanaWallet: { publicKey: () => solSender, connect: async () => solSender, signTransaction },
    });
    expect(res.done).toEqual(["sol-source-sign-swap", "burn"]);
    expect(res.txs.map((t) => t.hash)).toEqual(["sig-step-1", "sig-step-2"]);
    expect(submitSolana).toHaveBeenNthCalledWith(1, "intent-1", tx1, undefined, "sol-source-sign-swap");
    expect(submitSolana).toHaveBeenNthCalledWith(2, "intent-1", tx2, undefined, "burn");
  });

  it("verifies a Solana destination swap-tail journey with Jupiter preview and connectedSolanaAddress", () => {
    const solRecipient = Keypair.generate().publicKey.toBase58();
    const hop1 = seal({
      schemaVersion: 1,
      version: 1,
      id: "plan-hop1-cctp-sol",
      expiresAt: NOW + 600,
      journey: { from: { asset: BASE_USDC, amount: "10000000", decimals: 6 }, toAsset: SOL_USDC, recipient: solRecipient },
      compiled: { rail: "cctp-solana", shape: "C", carrier: BASE_USDC },
      amounts: {
        quoted: { asset: SOL_USDC, amount: "9900000", decimals: 6 },
        minimum: { asset: SOL_USDC, amount: "9800000", decimals: 6 },
      },
      delivers: { asset: SOL_USDC, minAmount: "9800000", isRequested: true },
      guarantee: { tier: 1, assumptions: ["circle-attestation"], settlementGuarantee: "provider", output: "firm_minimum" },
      steps: [
        {
          id: "approve-burn",
          dependsOn: [],
          walletMode: "evm-signer",
          expiresAt: NOW + 600,
          readiness: "executable",
          type: "approve",
          chain: "eip155:8453",
          token: BASE_USDC,
          spender: "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d",
          amount: "10000000",
        },
        {
          id: "burn",
          dependsOn: ["approve-burn"],
          walletMode: "evm-signer",
          expiresAt: NOW + 600,
          readiness: "executable",
          type: "tx",
          chain: "eip155:8453",
          to: "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d",
          data: "0x1234",
          value: "0",
        },
      ],
      verify: {
        allowedTargets: ["0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d"],
        allowedSpenders: ["0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d"],
        expectedRecipient: solRecipient,
      },
      fees: { maxTotalBps: 50, breakdown: [] },
    });
    const hop2Preview = seal({
      schemaVersion: 1,
      version: 1,
      id: "plan-hop2-jup-preview",
      expiresAt: NOW + 600,
      journey: { from: { asset: SOL_USDC, amount: "9900000", decimals: 6 }, toAsset: SOL_JUP, sender: solRecipient, recipient: solRecipient },
      compiled: { rail: "jupiter", shape: "C" },
      amounts: {
        quoted: { asset: SOL_JUP, amount: "12000000", decimals: 6 },
        minimum: { asset: SOL_JUP, amount: "11800000", decimals: 6 },
      },
      delivers: { asset: SOL_JUP, minAmount: "11800000", isRequested: true },
      guarantee: { tier: 2, assumptions: ["solver-fill"], settlementGuarantee: "provider", output: "firm_minimum" },
      steps: [
        {
          id: "wait",
          dependsOn: [],
          walletMode: "server",
          expiresAt: NOW + 600,
          readiness: "informational",
          type: "wait",
          until: "confirmed",
        } as WireStep,
      ],
      verify: { allowedTargets: [], allowedSpenders: [], expectedRecipient: solRecipient },
      fees: { maxTotalBps: 50, breakdown: [] },
    });
    const quote: TwoHopQuote = {
      kind: "two_hop",
      tail: "swap",
      via: { chain: SOL_CAIP2, asset: SOL_USDC },
      execution: { hop1: { plan: hop1 }, hop2Preview: { plan: hop2Preview } },
      journey: {
        version: 1,
        mode: "sequential_wallet",
        input: { asset: BASE_USDC, amount: "10000000", decimals: 6 },
        toAsset: SOL_JUP,
        recipient: solRecipient,
        expectedOutput: { asset: SOL_JUP, amount: "12000000", decimals: 6 },
        minimumOutput: { asset: SOL_JUP, amount: "11800000", decimals: 6 },
        outputGuarantee: "firm_minimum",
        fallback: null,
        minimumBasis: "second_order_on_expected_receipt",
        fees: {
          items: [],
          empx: { amounts: [], bps: 30, capBps: 100, withinCap: true },
          providerBridge: { amounts: [], bps: 10 },
          relayerGas: { amounts: [], bps: 0 },
          allIn: { bps: 40, ceilingBps: 100, hardCeilingBps: 10000, withinCeiling: true },
        },
        slippage: { toleranceBps: 50, origin: "caller" },
        tier: 2,
        hops: [
          { order: 1, planId: hop1.id, planHash: hop1.hash, rail: "cctp-solana", expiresAt: NOW + 600 },
          { order: 2, planId: hop2Preview.id, planHash: hop2Preview.hash, rail: "jupiter", expiresAt: NOW + 600 },
        ],
        expiresAt: NOW + 600,
        hash: "h",
        assessment: { status: "acceptable", label: "OK", reason: "ok", executableByApiKey: true },
        etaSec: 45,
        ranking: null,
      },
    };

    const ok = checkTwoHop(quote, {
      fromAsset: BASE_USDC,
      amount: "10000000",
      toAsset: SOL_JUP,
      sender: SENDER,
      recipient: solRecipient,
      connectedSolanaAddress: solRecipient,
      now: NOW,
    });
    expect(ok).toMatchObject({ ok: true, problems: [] });

    const missingWallet = checkTwoHop(quote, {
      fromAsset: BASE_USDC,
      amount: "10000000",
      toAsset: SOL_JUP,
      sender: SENDER,
      recipient: solRecipient,
      now: NOW,
    });
    expect(missingWallet.ok).toBe(false);
    expect(missingWallet.problems.join("; ")).toMatch(/connected Solana wallet/);

    const req = requiredWallets(8453, NON_EVM_CHAIN_IDS.SOL, { phase: "review", destinationSwap: true });
    expect(req.destinationAction).toBe("solana-sign-only");
  });
});
