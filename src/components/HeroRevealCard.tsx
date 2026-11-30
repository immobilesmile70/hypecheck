/// <reference types="next/image-types/global" />
"use client";

import Image from "next/image";
import { ArrowLeft, ArrowRight, ChevronsLeftRight } from "lucide-react";
import { useState, type CSSProperties } from "react";
import oatsImage from "./assets/fine-oats.webp";
import type { FeaturedPreview } from "./auditDisplay";

const thresholds = [78, 52, 28];

export function HeroRevealCard({ preview, onOpen }: { preview: FeaturedPreview; onOpen: () => void }) {
  const [position, setPosition] = useState(100);
  const count = preview.reviews.filter((_, i) => position < thresholds[i]).length;
  const showHype = position >= 85;

  return <article className="reveal-card" aria-label={preview.title + " featured investigation"}>
    <div className="reveal-stage" style={{ "--position": position + "%" } as CSSProperties}>
      <Image src={oatsImage} alt="Black pouch of oats beside a bowl of rolled flakes" fill preload
        sizes="(max-width: 760px) 100vw, (max-width: 1350px) 40vw, 500px"/>
      <div className="reveal-wipe" aria-hidden="true"/>
      <div className="reveal-badges">
        <span className="reveal-score">{showHype ? "Hype" : "Reality"} <b>{showHype ? preview.hype : preview.reality}</b></span>
        {count > 0 && <span className="review-key">Demo reviews</span>}
      </div>
      <ul className="reveal-reviews" aria-label="Illustrative buyer reviews">
        {preview.reviews.map((review, index) => <li key={review.text} aria-hidden={index >= count}>
          <div className="review-byline">
            {review.rating != null && <span>★ {review.rating}/5</span>}
            <span>{review.source}</span>
          </div>
          <blockquote>“{review.text}”</blockquote>
        </li>)}
      </ul>
      {showHype && <span className="slide-hint"><ArrowLeft size={16}/> Slide left to check reality</span>}
      <div className="reveal-divider" aria-hidden="true"/>
      <div className="reveal-grip" aria-hidden="true"><ChevronsLeftRight size={20}/></div>
      <input className="reveal-range" type="range" min={0} max={100} value={position}
        aria-label="Slide left to reveal buyer reviews"
        aria-valuetext={position + "%, " + count + " of " + preview.reviews.length + " reviews revealed"}
        onChange={event => setPosition(event.currentTarget.valueAsNumber)}/>
    </div>
    <footer className="reveal-footer">
      <div><small>Featured investigation</small><h2>{preview.title}</h2></div>
      <button type="button" onClick={onOpen}>Open featured investigation <ArrowRight size={16}/></button>
    </footer>
  </article>;
}
