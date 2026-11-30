"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { ArrowRight, ArrowUp } from "lucide-react";

export interface SerumPreview {
  gap: number; hype: number; reality: number;
  claim: string; author: string; review: string; rating: number;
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

export function LandingWalkthrough({ preview, onOpen }: { preview: SerumPreview; onOpen: () => void }) {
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
    <section className="signal-section" data-reveal><h2>What gets checked</h2>
      <div className="signal-groups">{signals.map(group => <div key={group.name}>
        <span className="tag">{group.name}</span><h3>{group.purpose}</h3>
        <ul>{group.sources.map(source => <li key={source}>{source}</li>)}</ul>
      </div>)}</div>
      <p className="verdict-context">Collected via Scrapingdog APIs and synthesized by OpenRouter.</p>
    </section>
    <section className="excerpt" data-reveal><header><h2>Inside the serum audit</h2><span className="tag">Saved demo</span></header>
      <div className="excerpt-grid"><figure><figcaption>Creator claim</figcaption><blockquote>“{preview.claim}”</blockquote><small>{preview.author}</small></figure>
        <figure><figcaption>Verified review</figcaption><blockquote>“{preview.review}”</blockquote><small>Illustrative Amazon review · {preview.rating}/5</small></figure>
        <div className="gap-dial" style={{ "--arc": Math.min(100, Math.abs(preview.gap)) + "%" } as CSSProperties}>
          <span><strong>{preview.gap > 0 ? "+" : ""}{preview.gap}</strong>Hype gap · pts</span></div>
      </div>
      <button className="quiet excerpt-link" onClick={onOpen}>Open full serum audit <ArrowRight size={16}/></button>
    </section>
    <section className="guide" aria-labelledby="guide-title">
      <h2 id="guide-title">How HYPECHECK works</h2>
      <div><ol>{steps.map(([title, detail], index) => <li key={title} data-reveal>
        <span aria-hidden="true">0{index + 1}</span><div><h3>{title}</h3><p>{detail}</p></div>
      </li>)}</ol>
      <a href="#audit-query" className="primary" onClick={event => {
        event.preventDefault();
        const input = document.getElementById("audit-query");
        input?.focus({ preventScroll: true });
        input?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center" });
      }}>Start an audit <ArrowUp size={16}/></a></div>
    </section>
  </div>;
}
