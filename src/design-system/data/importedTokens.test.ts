import { createPublicClient, custom, encodeAbiParameters, getAddress, HttpRequestError, stringToHex, toFunctionSelector, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importedTokensForChain, lookupImportToken, rememberImportedToken } from "./importedTokens";
import type { V2TokenConfig } from "./v2TokenView";

const ADDRESS = getAddress("0x9a1f000000000000000000000000000000003c7a");
const NAME = toFunctionSelector("name()");
const SYMBOL = toFunctionSelector("symbol()");
const DECIMALS = toFunctionSelector("decimals()");
const str = (v: string) => encodeAbiParameters([{ type: "string" }], [v]);
const num = (v: number) => encodeAbiParameters([{ type: "uint8" }], [v]);

/** A real viem client whose chain answers each selector with the given return data. */
const chain = (answers: Record<string, Hex>) =>
  createPublicClient({
    transport: custom({
      request: async ({ params }) => answers[(params[0] as { data: Hex }).data.slice(0, 10)] ?? "0x",
    }),
  });

describe("lookupImportToken", () => {
  it("reads name, symbol and decimals from the contract", async () => {
    const client = chain({ [NAME]: str("Doge Two"), [SYMBOL]: str("DOGE2"), [DECIMALS]: num(9) });
    expect(await lookupImportToken(client, ADDRESS)).toEqual({ address: ADDRESS, ticker: "DOGE2", name: "Doge Two", decimals: 9 });
  });

  it("returns the checksummed address, since a badly cased one can be refused when the swap is encoded", async () => {
    const client = chain({ [NAME]: str("USD Coin"), [SYMBOL]: str("USDC"), [DECIMALS]: num(6) });
    const token = await lookupImportToken(client, "0xAF88d065e77c8cc2239327c5edb3a432268e5831");
    expect(token?.address).toBe("0xaf88d065e77c8cC2239327C5EDb3A432268e5831");
  });

  it("reads old tokens that return bytes32 strings", async () => {
    const client = chain({ [NAME]: stringToHex("Maker", { size: 32 }), [SYMBOL]: stringToHex("MKR", { size: 32 }), [DECIMALS]: num(18) });
    expect(await lookupImportToken(client, ADDRESS)).toMatchObject({ ticker: "MKR", name: "Maker" });
  });

  it("uses the symbol when the contract has no name", async () => {
    const client = chain({ [SYMBOL]: str("DOGE2"), [DECIMALS]: num(9) });
    expect(await lookupImportToken(client, ADDRESS)).toMatchObject({ name: "DOGE2" });
  });

  it("returns null when the address is not a token", async () => {
    expect(await lookupImportToken(chain({}), ADDRESS)).toBeNull();
  });

  it("returns null for 0 decimals, which the quote code would read as 18", async () => {
    const client = chain({ [NAME]: str("Ticket"), [SYMBOL]: str("TIX"), [DECIMALS]: num(0) });
    expect(await lookupImportToken(client, ADDRESS)).toBeNull();
  });

  it("strips invisible characters and caps the length of contract-supplied text", async () => {
    const client = chain({ [NAME]: str("x".repeat(500)), [SYMBOL]: str("US​D‮C\n"), [DECIMALS]: num(6) });
    const token = await lookupImportToken(client, ADDRESS);
    expect(token?.ticker).toBe("USDC");
    expect(token?.name.length).toBeLessThanOrEqual(64);
  });

  it("throws when the network fails, so it is not reported as a missing token", async () => {
    const client = createPublicClient({
      transport: custom({ request: async () => { throw new HttpRequestError({ url: "https://rpc.test" }); } }, { retryCount: 0 }),
    });
    await expect(lookupImportToken(client, ADDRESS)).rejects.toThrow();
  });
});

describe("imported token storage", () => {
  const listed: V2TokenConfig[] = [
    { chainId: 369, ticker: "USDC", name: "USD Coin", address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6, trust: "verified" },
  ];
  const doge = { address: ADDRESS, ticker: "DOGE2", name: "Doge Two", decimals: 9 };
  let mem: Map<string, string>;
  beforeEach(() => {
    mem = new Map();
    vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps an imported token on its own chain only", () => {
    rememberImportedToken(369, doge);
    expect(importedTokensForChain(369, listed)).toEqual([expect.objectContaining({ ...doge, chainId: 369, imported: true, trust: "unverified" })]);
    expect(importedTokensForChain(1, [])).toEqual([]);
  });

  it("stores one entry per address, whatever its case", () => {
    rememberImportedToken(369, doge);
    rememberImportedToken(369, { ...doge, address: ADDRESS.toUpperCase().replace("0X", "0x") });
    expect(importedTokensForChain(369, listed)).toHaveLength(1);
  });

  it("drops an imported token once our list carries it", () => {
    rememberImportedToken(369, { ...doge, address: listed[0]!.address!.toLowerCase() });
    expect(importedTokensForChain(369, listed)).toEqual([]);
  });

  it("labels a token that copies a verified ticker as a look-alike and never gives it that ticker's logo", () => {
    rememberImportedToken(369, { ...doge, ticker: "usdc" });
    expect(importedTokensForChain(369, listed)[0]).toMatchObject({ trust: "lookalike", logoUrl: "/icons/unknown-token.svg" });
  });

  it("ignores corrupt or malformed stored data", () => {
    mem.set("empx.importedTokens.369", "{not json");
    expect(importedTokensForChain(369, listed)).toEqual([]);
    mem.set("empx.importedTokens.369", JSON.stringify([{ address: "nope", ticker: "X", name: "X", decimals: 18 }, { ...doge, decimals: "9" }, null, doge]));
    expect(importedTokensForChain(369, listed)).toHaveLength(1);
  });

  it("does not throw when storage is blocked", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
    expect(() => rememberImportedToken(369, doge)).not.toThrow();
    expect(importedTokensForChain(369, listed)).toEqual([]);
  });
});
