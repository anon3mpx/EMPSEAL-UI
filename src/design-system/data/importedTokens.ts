/**
 * Tokens the user added by pasting a contract address that is not on our
 * list. Their name and ticker are whatever the contract says, so nothing here
 * may be trusted for logos, fees or verification. Stored per chain; storage
 * failures read as an empty list and drop writes.
 */
import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  erc20Abi,
  erc20Abi_bytes32,
  getAddress,
  hexToString,
  isAddress,
  type Address,
  type PublicClient,
} from "viem";
import type { V2TokenConfig } from "./v2TokenView";

export interface ImportedToken {
  address: string;
  ticker: string;
  name: string;
  decimals: number;
}

/** Shown for every imported token: the usual lookup falls back to the ticker, so a fake USDC would get USDC's logo. */
const IMPORTED_LOGO = "/icons/unknown-token.svg";
/** viem 2 types readContract as needing this key; it is unused here. */
const authorizationList = undefined;
const storageKey = (chainId: number) => `empx.importedTokens.${chainId}`;

/** The contract answered, but not as a token (no code, no such function, revert). */
function notAToken(error: unknown): boolean {
  return error instanceof BaseError &&
    !!error.walk((e) => e instanceof ContractFunctionRevertedError || e instanceof ContractFunctionZeroDataError);
}

/** Contract text without control or invisible characters, which can disguise a ticker. */
const clean = (text: string, max: number) => text.replace(/\p{C}/gu, "").trim().slice(0, max);

async function readText(client: Pick<PublicClient, "readContract">, address: Address, functionName: "name" | "symbol"): Promise<string> {
  try {
    return await client.readContract({ address, abi: erc20Abi, functionName, authorizationList });
  } catch (error) {
    if (notAToken(error)) return "";
    // Old tokens (MKR and its PulseChain copy) return bytes32 instead of string.
    return hexToString(await client.readContract({ address, abi: erc20Abi_bytes32, functionName, authorizationList }), { size: 32 });
  }
}

/** The token at `address`, or null when there is none we can trade. Throws when the network fails. */
export async function lookupImportToken(client: Pick<PublicClient, "readContract">, address: string): Promise<ImportedToken | null> {
  const contract = getAddress(address);
  const [name, symbol, decimals] = await Promise.all([
    readText(client, contract, "name"),
    readText(client, contract, "symbol"),
    client.readContract({ address: contract, abi: erc20Abi, functionName: "decimals", authorizationList }).catch((error) => {
      if (notAToken(error)) return 0;
      throw error;
    }),
  ]);
  const ticker = clean(symbol, 24);
  // useSwapQuoteFetch reads 0 decimals as 18, so such a token would be quoted at the wrong amount.
  if (!ticker || !decimals) return null;
  return { address: contract, ticker, name: clean(name, 64) || ticker, decimals };
}

function isImportedToken(t: unknown): t is ImportedToken {
  const v = t as ImportedToken | null;
  return typeof v?.address === "string" && isAddress(v.address, { strict: false }) &&
    typeof v.ticker === "string" && typeof v.name === "string" && Number.isInteger(v.decimals) && v.decimals > 0;
}

function readStored(chainId: number): ImportedToken[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey(chainId)) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isImportedToken) : [];
  } catch {
    return [];
  }
}

export function rememberImportedToken(chainId: number, { address, ticker, name, decimals }: ImportedToken): void {
  const others = readStored(chainId).filter((t) => t.address.toLowerCase() !== address.toLowerCase());
  try {
    localStorage.setItem(storageKey(chainId), JSON.stringify([...others, { address, ticker, name, decimals }]));
  } catch {
    // storage unavailable: the token has to be pasted again next time
  }
}

/** An imported token as a list entry; one that copies a verified ticker is a look-alike. */
export function importedTokenConfig(chainId: number, token: ImportedToken, listed: V2TokenConfig[]): V2TokenConfig {
  const ticker = token.ticker.toUpperCase();
  const copies = listed.some((t) => t.trust === "verified" && t.ticker.toUpperCase() === ticker);
  return { ...token, chainId, logoUrl: IMPORTED_LOGO, trust: copies ? "lookalike" : "unverified", imported: true };
}

/** The user's imported tokens on a chain, without any our list has since added. */
export function importedTokensForChain(chainId: number, listed: V2TokenConfig[]): V2TokenConfig[] {
  const known = new Set(listed.map((t) => t.address?.toLowerCase()));
  return readStored(chainId)
    .filter((t) => !known.has(t.address.toLowerCase()))
    .map((t) => importedTokenConfig(chainId, t, listed));
}
