import { useEffect, useRef, useState } from "react";
import { formatUnits } from "viem";
import { getV2Chain } from "../../../design-system/data/v2ChainView";
import { tickerForAsset } from "./assets";
import type { CrossV2Client } from "./client";
import { errText } from "./errors";
import type { DepositInstruction } from "./planCheck";
import { btcTxidValid, depositReferenceNeeded } from "./providerReference";
import { useV2Intent } from "./useV2Intent";
import { adapters } from "@/lib/wallet/adapters/impl/bitcoin";
import { NON_EVM_CHAIN_IDS } from "@/lib/wallet/chainKind";
import { recommendedBtcFeeRate, sendBitcoinDeposit } from "../execution/bitcoinDeposit";
import { canSendMemoDeposit, sendMemoDeposit } from "../execution/memoDeposit";
import type { CrossWalletAccount } from "./useCrossWallets";

interface BroadcastAttempt { txid?: string; linked?: boolean }
function savedAttempt(key: string): BroadcastAttempt | null {
  try {
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) as BroadcastAttempt : null;
  } catch { return null; }
}

function txExplorer(chainId: number | undefined, txid: string) {
  const hash = encodeURIComponent(txid.replace(/^0x/i, ""));
  switch (chainId) {
    case NON_EVM_CHAIN_IDS.BTC: return `https://mempool.space/tx/${hash}`;
    case NON_EVM_CHAIN_IDS.COSMOS: return `https://www.mintscan.io/cosmos/tx/${hash}`;
    case NON_EVM_CHAIN_IDS.TRON: return `https://tronscan.org/#/transaction/${hash}`;
    case NON_EVM_CHAIN_IDS.XRP: return `https://xrpscan.com/tx/${hash}`;
  }
}

export interface DepositInstructionsProps {
  instruction: DepositInstruction;
  rail: string;
  intentId: string;
  client: CrossV2Client;
  sourceAddress?: string;
  account?: CrossWalletAccount;
}

export default function DepositInstructions({ instruction: i, rail, intentId, client, sourceAddress, account }: DepositInstructionsProps) {
  const key = `empx:deposit-attempt:${intentId}`;
  const [attempt, setAttempt] = useState(() => savedAttempt(key));
  const attemptRef = useRef(attempt);
  const txid = attempt?.txid;
  const explorer = txid ? txExplorer(i.chainId, txid) : undefined;
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [reference, setReference] = useState(txid ?? "");
  const [linked, setLinked] = useState(attempt?.linked === true);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [feeFallback, setFeeFallback] = useState(false);
  const intent = useV2Intent(client, undefined, null, errText);
  const track = intent.track;
  useEffect(() => {
    track({ intentId, createdAt: Date.now(), fromChain: i.chain, toChain: "", toAsset: "", sourceTxs: [] });
  }, [track, intentId, i.chain]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  const chain = i.chainId === undefined ? undefined : getV2Chain(i.chainId);
  const amount = formatUnits(BigInt(i.amount), i.decimals);
  const ticker = tickerForAsset(i.asset) ?? chain?.ticker ?? i.asset;
  const seconds = Math.max(0, i.expiresAt - now);
  const needsReference = depositReferenceNeeded(rail);
  const cannotSend = sending || attempt !== null || linking || linked || seconds === 0 || !sourceAddress;

  // Mark the attempt at the broadcast boundary, so remounts/reloads cannot prompt another payment.
  function remember(a: BroadcastAttempt) {
    attemptRef.current = a;
    setAttempt(a);
    try { localStorage.setItem(key, JSON.stringify(a)); } catch { /* The in-page guard still applies. */ }
  }

  async function attach(hash: string) {
    await client.attachReference(intentId, hash);
    remember({ txid: hash, linked: true });
    setLinked(true);
  }

  async function link() {
    if (sendingRef.current || linking || linked || !btcTxidValid(reference.trim())) return;
    setLinking(true);
    setError(null);
    if (!attemptRef.current) remember({});
    try {
      await attach(reference.trim());
    } catch (e) {
      setError(`${errText(e)} Retry linking the existing transaction; do not send again.`);
    } finally {
      setLinking(false);
    }
  }

  async function send(run: (onBroadcasting: () => void) => Promise<string>) {
    if (cannotSend || sendingRef.current || attemptRef.current || savedAttempt(key)) return;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      const hash = await run(() => {
        if (Date.now() >= i.expiresAt * 1000) throw new Error("Deposit quote expired; do not send funds.");
        if (attemptRef.current || savedAttempt(key)) throw new Error("A deposit was already attempted.");
        remember({});
      });
      remember({ txid: hash });
      setReference(hash);
      if (needsReference) await attach(hash);
    } catch (e) {
      const a = attemptRef.current ?? savedAttempt(key);
      const next = needsReference ? " If sent, link its transaction ID below." : " Keep tracking the intent below.";
      const recovery = a?.txid ? " The deposit was sent. Link the existing transaction; do not send again."
        : a ? ` The wallet may already have sent this deposit. Check your wallet before paying again.${next}` : "";
      setError(`${errText(e)}${recovery}`);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  function sendBitcoin(adapter: (typeof adapters)[number]) {
    const signer = adapter.bitcoinDeposit;
    if (!sourceAddress || !signer?.supports(sourceAddress)) return;
    return send(async (onBroadcasting) => {
      const connected = await adapter.connect();
      if (connected.address !== sourceAddress) throw new Error(`Connect the wallet for ${sourceAddress}; this quote refunds to it.`);
      if (!connected.actions?.includes("bitcoin-psbt")) throw new Error("This account cannot sign the BTC deposit. Use the external instructions.");
      const fee = await recommendedBtcFeeRate();
      setFeeFallback(fee.fallback);
      if (Date.now() >= i.expiresAt * 1000) throw new Error("Deposit quote expired; do not send funds.");
      return sendBitcoinDeposit({ depositAddress: i.address, amountSats: BigInt(i.amount), memo: i.memo,
        sourceAddress, providerName: signer.providerName, feeRateSatsPerVb: fee.rate, onBroadcasting });
    });
  }

  return (
    <section aria-label="Deposit instructions" style={{ display: "grid", gap: 10, overflowWrap: "anywhere" }}>
      <h3>Deposit on {chain?.name ?? i.chain}</h3>
      {i.chainId === NON_EVM_CHAIN_IDS.BTC &&
        adapters
          .filter((a) => sourceAddress && a.bitcoinDeposit?.supports(sourceAddress))
          .map((adapter) => (
            <button
              key={adapter.brand}
              type="button"
              disabled={cannotSend}
              onClick={() => void sendBitcoin(adapter)}
            >
              Send with {adapter.brand === "Unisat" ? "UniSat" : adapter.brand}
            </button>
          ))}
      {account && sourceAddress && canSendMemoDeposit({ account, instruction: i, expectedSourceAddress: sourceAddress }) && (
        <button type="button" disabled={cannotSend} onClick={() => void send(async (onBroadcasting) =>
          (await sendMemoDeposit({ account, instruction: i, expectedSourceAddress: sourceAddress, onBroadcasting })).txid)}>
          Send with {account.brand}
        </button>
      )}
      {feeFallback && <p role="note">Fee estimate unavailable; using 8 sat/vB.</p>}
      {explorer ? <a href={explorer} target="_blank" rel="noreferrer">{txid}</a> : txid && <p>Transaction: {txid}</p>}
      {attempt && !linked && !error && <p role="note">
        {txid ? "Deposit sent." : "A deposit may already have been sent. Check your wallet."}
        {needsReference ? " Link its transaction ID below; do not send again." : " Keep tracking the intent below; do not send again."}
      </p>}
      <div>
        {amount} {ticker}{" "}
        <button
          type="button"
          aria-label="Copy amount"
          onClick={() => void navigator.clipboard.writeText(amount).catch((e) => setError(errText(e)))}
        >
          Copy
        </button>
      </div>
      <div>
        {i.address}{" "}
        <button
          type="button"
          aria-label="Copy address"
          onClick={() => void navigator.clipboard.writeText(i.address).catch((e) => setError(errText(e)))}
        >
          Copy address
        </button>
      </div>
      {i.memo !== undefined && (
        <div>
          <div>
            <span style={{ whiteSpace: "pre-wrap" }}>{i.memo}</span>{" "}
            <button
              type="button"
              aria-label="Copy memo"
              onClick={() => void navigator.clipboard.writeText(i.memo!).catch((e) => setError(errText(e)))}
            >
              Copy memo
            </button>
          </div>
          <p role="note">Include this memo or the funds cannot be matched</p>
        </div>
      )}
      <p role="timer">
        {seconds > 0
          ? `Expires in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
          : "Deposit quote expired; do not send funds."}
      </p>
      {needsReference && (
        <div>
          <label htmlFor={`deposit-reference-${intentId}`}>Transaction ID</label>
          <input
            id={`deposit-reference-${intentId}`}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            readOnly={!!txid}
            disabled={linked || linking || sending}
          />
          <button type="button" onClick={() => void link()} disabled={linked || linking || sending || !btcTxidValid(reference.trim())}>
            {linked ? "Transaction linked" : "Link transaction"}
          </button>
        </div>
      )}
      {intent.status && <p>Status: {intent.status.status}</p>}
      {(error || intent.pollError) && <p role="alert">{error ?? intent.pollError}</p>}
    </section>
  );
}
