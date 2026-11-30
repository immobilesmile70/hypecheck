import { getPresetById } from "@presets";
import { AuditDesk } from "@/components/AuditDesk";
import { demos, sourceNames } from "@/components/auditDisplay";

export default function Home() {
  const featured = getPresetById(demos[0].id)!;
  const { hypeClaim } = featured.contradictions[0];
  return <AuditDesk preview={{
    title: featured.entityName,
    gap: featured.scores.hypeGap, hype: featured.scores.hypeScore, reality: featured.scores.realityScore,
    claim: hypeClaim.quote, author: hypeClaim.author,
    reviews: featured.contradictions.flatMap(item => item.realityCheck.quotes).slice(0, 3).map(quote => ({
      text: quote.text, rating: quote.rating, source: sourceNames[quote.source === "reddit" ? "google_reddit" : quote.source],
    })),
  }}/>;
}
