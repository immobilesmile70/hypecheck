import serum from "../../data/presets/viral-skincare-serum.json";
import { AuditDesk } from "@/components/AuditDesk";

export default function Home() {
  const example = serum.contradictions[0];
  return <AuditDesk preview={{
    gap: serum.scores.hypeGap, hype: serum.scores.hypeScore, reality: serum.scores.realityScore,
    claim: example.hypeClaim.quote, author: example.hypeClaim.author,
    review: example.realityCheck.quotes[0].text, rating: example.realityCheck.quotes[0].rating,
  }}/>;
}
