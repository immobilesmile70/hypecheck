"use client";

import { useEffect, useRef, type MouseEvent } from "react";
import { ArrowRight, ArrowUp, MessageSquareText, TicketPercent, Sun } from "lucide-react";
import type { FeaturedPreview } from "./auditDisplay";

const contrasts = [
  { icon: TicketPercent, claim: "Use my code. Literally life-changing.", finding: "A discount code can pay the creator on every sale. We flag the wording so you can weigh that incentive." },
  { icon: Sun, claim: "Zero flaws. My daily staple.", finding: "A close-up can hide a defect. Low-star reviews show what buyers noticed after the camera stopped." },
  { icon: MessageSquareText, claim: "Everyone is obsessed.", finding: "Reddit threads can tell a different story. Look for the same complaint across independent accounts." },
];

function focusAuditQuery(event: MouseEvent<HTMLAnchorElement>) {
  const input = document.getElementById("audit-query");
  if (!input) return;
  event.preventDefault();
  input.focus({ preventScroll: true });
  input.scrollIntoView({ block: "center" });
}

const signals = [
  { name: "Hype signals", purpose: "Where the pitch starts", sources: ["YouTube & Shorts", "X (Twitter)", "AI Overviews"] },
  { name: "Reality signals", purpose: "Where people report back", sources: ["Flipkart", "Myntra", "Google Maps", "Reddit"] },
];
const steps = [
  ["Bring the claim", "Drop a name, link or screenshot. HYPECHECK identifies the product or place."],
  ["Cross-check the sources", "Compare the pitch with marketplace reviews, visitor accounts and community discussions."],
  ["Trace the verdict", "Inspect sponsor cues, jump to a timestamp and read the review behind each contradiction."],
];

export function LandingWalkthrough({ preview, onOpen }: { preview: FeaturedPreview; onOpen: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!root.current || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) {
          target.classList.add("in-view");
          observer.unobserve(target);
        }
      }
    });
    for (const item of root.current.querySelectorAll("[data-reveal]")) observer.observe(item);
    return () => observer.disconnect();
  }, []);

  return <div ref={root} className="walkthrough">
    <section className="influencer-section" id="influencer-check" aria-labelledby="influencer-title">
      <header data-reveal>
        <h2 id="influencer-title">Your favourite influencer <em>might be lying.</em></h2>
        <p>Undisclosed sponsorships, affiliate codes and just-right lighting can hide defects, frequent returns and one-star complaints.</p>
      </header>
      <div className="contrast-grid">{contrasts.map(({ icon: Icon, claim, finding }) =>
        <figure key={claim} data-reveal>
          <Icon aria-hidden="true" size={20}/>
          <blockquote>“{claim}”</blockquote>
          <figcaption>{finding}</figcaption>
        </figure>)}</div>
      <a className="contrast-cta" href="#audit-query" onClick={focusAuditQuery}>Test a link or screenshot <ArrowUp size={16}/></a>
    </section>
    <section className="signal-section" data-reveal><h2>What gets checked</h2>
      <div className="signal-groups">{signals.map(group => <div key={group.name}>
        <span className="tag">{group.name}</span><h3>{group.purpose}</h3>
        <ul>{group.sources.map(source => <li key={source}>{source}</li>)}</ul>
      </div>)}</div>
      <p className="verdict-context">Collected via Scrapingdog APIs and synthesized by OpenRouter.</p>
    </section>
    <section className="excerpt" data-reveal><header><h2>Inside the oats audit</h2><span className="tag">Saved demo</span></header>
      <div className="excerpt-grid"><figure><figcaption>Creator claim</figcaption><blockquote>“{preview.claim}”</blockquote><small>{preview.author}</small></figure>
        <figure><figcaption>Buyer review</figcaption><blockquote>“{preview.reviews[0].text}”</blockquote><small>Illustrative {preview.reviews[0].source} review · {preview.reviews[0].rating}/5</small></figure>
        <div className="gap-dial">
          <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="47" pathLength="100"
            strokeDasharray={Math.min(100, Math.abs(preview.gap)) + " 100"}/></svg>
          <span><strong>{preview.gap > 0 ? "+" : ""}{preview.gap}</strong>Hype gap · pts</span></div>
      </div>
      <button className="quiet excerpt-link" onClick={onOpen}>Open full oats audit <ArrowRight size={16}/></button>
    </section>
    <section className="guide" aria-labelledby="guide-title">
      <h2 id="guide-title">How HYPECHECK works</h2>
      <div><ol>{steps.map(([title, detail], index) => <li key={title} data-reveal>
        <span aria-hidden="true">0{index + 1}</span><div><h3>{title}</h3><p>{detail}</p></div>
      </li>)}</ol>
      <a href="#audit-query" className="primary" onClick={focusAuditQuery}>Start an audit <ArrowUp size={16}/></a></div>
    </section>
  </div>;
}
