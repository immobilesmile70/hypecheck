"use client";

import { ArrowUpRight, BadgeCheck, Play, Star, X } from "lucide-react";
import { useRef, useState } from "react";
import type { ContradictionItem } from "@/types/audit";
import { safeLink, sourceNames } from "./auditDisplay";

export function ContradictionCard({ item }: { item: ContradictionItem }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [playing, setPlaying] = useState(false);
  const { hypeClaim: claim, realityCheck } = item;
  const time = Math.floor(claim.timestampSec ?? 0);
  const stamp = [Math.floor(time / 60), time % 60].map(v => String(v).padStart(2, "0")).join(":");
  const video = claim.videoId && /^[\w-]{11}$/.test(claim.videoId) && claim.timestampSec !== undefined ? claim.videoId : null;
  const claimSource = { youtube: sourceNames.youtube, social: "Social", ai_overview: sourceNames.google_ai_overview,
    x: sourceNames.x, listing: "Product listing" }[claim.source];
  return <article className="comparison">
    <header><h3>{item.aspect}</h3><span className={"tag severity-" + item.severity}>{item.severity} severity</span></header>
    <div className="split"><section><h4>The hype</h4><blockquote>“{claim.quote}”</blockquote>
      <div className="byline"><span className="tag">{claimSource}</span>{claim.author}
        {claim.sponsoredSignal && <span className="tag warn">Sponsor cue</span>}
        {safeLink(claim.url) && <a href={safeLink(claim.url)} target="_blank" rel="noreferrer">Source <ArrowUpRight size={13}/></a>}
      </div>
      {video && <button type="button" className="timestamp" onClick={() => { dialog.current?.showModal(); setPlaying(true); }}>
        <Play size={13}/> {stamp}</button>}
    </section><section><h4>The reality</h4><p>{realityCheck.summary}</p>
      {realityCheck.statLabel && <span className="tag stat">{realityCheck.statLabel}</span>}
      {realityCheck.quotes.map((quote, i) => <figure key={i}><blockquote>“{quote.text}”</blockquote>
        <figcaption className="byline">
          <span>{sourceNames[quote.source === "reddit" ? "google_reddit" : quote.source]}</span>
          {quote.author && <span>{quote.author}</span>}
          {quote.rating !== undefined && <span><Star size={12}/> {quote.rating}/5</span>}
          {quote.verified && <span><BadgeCheck size={14}/> Verified</span>}
          {safeLink(quote.url) && <a href={safeLink(quote.url)} target="_blank" rel="noreferrer">Source <ArrowUpRight size={13}/></a>}
        </figcaption></figure>)}
    </section></div>
    {video && <dialog ref={dialog} className="video-dialog" aria-label={"Video evidence for " + item.aspect}
      onClose={() => setPlaying(false)}>
      <header><h3>{item.aspect} · {stamp}</h3><button type="button" aria-label="Close video" autoFocus
        onClick={() => dialog.current?.close()}><X size={20}/></button></header>
      {playing && <iframe title={"Video evidence at " + stamp} src={`https://www.youtube.com/embed/${video}?start=${time}&autoplay=1`}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />}
      <a href={`https://www.youtube.com/watch?v=${video}&t=${time}s`} target="_blank" rel="noreferrer">Open on YouTube <ArrowUpRight size={14}/></a>
    </dialog>}
  </article>;
}
