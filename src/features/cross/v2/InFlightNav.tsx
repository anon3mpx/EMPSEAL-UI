// Navbar tag for this wallet's unfinished cross-chain transfers, on every dapp page.
import InFlightIndicator from "../../../design-system/components/InFlightIndicator";
import { createCrossV2Client, type CrossV2Client } from "./client";
import { useInFlightIntents } from "./useInFlightIntents";

let shared: CrossV2Client | undefined;
const sharedClient = () => (shared ??= createCrossV2Client());

export default function InFlightNav({ wallet }: { wallet: string | undefined }) {
  const { count, latestId } = useInFlightIntents(sharedClient(), wallet);
  return <InFlightIndicator count={count} href={`/cross-v2?engine=v2${latestId ? `&intent=${encodeURIComponent(latestId)}` : ""}`} />;
}
