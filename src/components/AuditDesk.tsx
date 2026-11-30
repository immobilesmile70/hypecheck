/// <reference types="next/image-types/global" />
"use client";

import Image from "next/image";
import { ArrowLeft, ArrowUpRight, BookOpen, Focus, ScanEye, X } from "lucide-react";
import { useRef, useState } from "react";
import { useAuditStream } from "@/hooks/useAuditStream";
import { AuditReportView } from "./AuditReportView";
import { PipelineStepper } from "./PipelineStepper";
import { SmartOmnibox } from "./SmartOmnibox";
import { demos } from "./auditDisplay";
import { LandingWalkthrough, type SerumPreview } from "./LandingWalkthrough";
import serumImage from "./assets/serum-study.webp";

export function AuditDesk({ preview }: { preview: SerumPreview }) {
  const audit = useAuditStream();
  const [query, setQuery] = useState("");
  const [inputKey, setInputKey] = useState(0);
  const method = useRef<HTMLDialogElement>(null);
  const idle = audit.status === "idle";
  const sampleNotice = audit.report?.id === "sample-product"
    ? audit.stages.find(stage => stage.stage === "ingest")?.detail : null;

  function prepare(value: string) {
    setQuery(value);
    setInputKey(key => key + 1);
    scrollToDesk();
  }
  function runDemo(id: string, name: string) {
    prepare(name);
    void audit.start({ inputType: "text", presetId: id });
  }
  function newAudit() {
    audit.reset();
    prepare("");
    requestAnimationFrame(() => document.getElementById("audit-query")?.focus({ preventScroll: true }));
  }
  function scrollToDesk() {
    method.current?.close();
    requestAnimationFrame(() => window.scrollTo({ top: 0,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }));
  }
  const input = <SmartOmnibox key={inputKey} audit={audit} query={query} onQuery={setQuery} onDemo={runDemo} onSubmitAudit={scrollToDesk}/>;

  return <div className="app-shell">
    <a className="skip-link" href="#desk">Skip to audit desk</a>
    <header className="masthead"><div className="wrap mast-inner">
      <button type="button" className="brand" aria-label="Hypecheck home" onClick={newAudit}>
        <span className="brand-mark"><ScanEye size={23}/></span>HYPECHECK</button>
      <nav aria-label="Primary"><a href="#desk" aria-current="page">Audit desk</a>
        <button type="button" onClick={() => method.current?.showModal()}><BookOpen size={15}/> Method</button></nav>
    </div></header>
    <main id="desk" className="wrap">
        <div className={idle ? "lead" : "workspace-input"}>
          <section className={idle ? "lead-copy" : "active-input"}>
            {idle ? <><h1>Look past<br/><em>the hype.</em></h1>
            <p className="lede">Check the pitch against the reviews. Start with a name, ad screenshot, or link from Flipkart, Myntra, Google Maps, YouTube Shorts, X or Instagram Reels.</p></>
              : <div className="workspace-head"><h1>Audit desk</h1><button type="button" className="quiet" onClick={newAudit}><ArrowLeft size={15}/> New audit</button></div>}
            {input}
          </section>
          {idle && <button type="button" className="featured" aria-label="Open featured skincare serum demo"
            onClick={() => runDemo(demos[0].id, demos[0].title)}>
            <span className="feature-image">
              <Image src={serumImage} alt="A glossy serum drop on polished glass beside a streak catching fibres on a swatch" fill priority sizes="(max-width: 760px) 100vw, 40vw"/>
              <span className="feature-label"><Focus size={14}/> Featured demo</span>
              <span className="photo-scores"><span>Hype <b>{preview.hype}</b></span><span>Reality <b>{preview.reality}</b></span></span>
            </span>
            <span className="feature-caption"><span><small>Product investigation</small><strong>Glass-skin serum</strong></span>
              <span className="open-icon"><ArrowUpRight size={22}/></span></span>
          </button>}
        </div>
        {idle ? <LandingWalkthrough preview={preview} onOpen={() => runDemo(demos[0].id, demos[0].title)}/>
       : <>
        <div role="status" className="sr-only">{audit.status === "complete" ? "Audit complete. The reality audit report is ready." : audit.status}</div>
        {sampleNotice && <p className="sample-notice">{sampleNotice}</p>}
        {!audit.report && (audit.status === "uploading" || audit.status === "streaming") && <div className="scan-card">
          <svg width="84" height="36" viewBox="0 0 84 36" aria-hidden="true" fill="none">
            <path d="M2 18H82" stroke="var(--rule)" strokeWidth="2"/>
            {[8, 17, 28, 19, 9, 15, 25, 14, 6].map((height, index) => <path key={index}
              className="scan-bar" style={{ animationDelay: (index * -0.14) + "s" }}
              d={`M${6 + index * 9} ${18 - height / 2}v${height}`} stroke="var(--lime)" strokeWidth="3" strokeLinecap="round"/>)}
          </svg>
          <span>{audit.status === "uploading" ? "Uploading your screenshot…" : "Checking the evidence…"}</span>
        </div>}
        {audit.report && <AuditReportView key={audit.report.id} report={audit.report} onAlternative={name => {
          prepare(name); void audit.start({ inputType: "text", query: name });
        }}/>}
        <PipelineStepper audit={audit}/>
      </>}
    </main>
    <footer className="wrap footer"><span>HYPECHECK</span><span>Consumer audit desk</span></footer>
    <dialog className="method" ref={method} aria-labelledby="method-title">
      <header><h2 id="method-title">How an audit works</h2><button type="button" aria-label="Close method" autoFocus onClick={() => method.current?.close()}><X size={20}/></button></header>
      <ol><li><b>Identify the subject</b><p>A name, link or screenshot determines which product or place to investigate.</p></li>
        <li><b>Compare the evidence</b><p>Promotional claims are paired with buyer reviews, visitor accounts and Reddit discussions when available.</p></li>
        <li><b>Read the gap</b><p>The hype score minus the reality score gives the gap in points. A positive gap means the claims outscored the reviews.</p></li>
      </ol><p className="method-note">Saved demos use illustrative evidence. Each report lists its sources and their status.</p>
    </dialog>
  </div>;
}
