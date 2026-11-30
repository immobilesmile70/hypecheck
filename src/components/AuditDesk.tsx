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
import serumImage from "./assets/serum-study.webp";

interface Preview { gap: number; claim: string; author: string; review: string; rating: number }

export function AuditDesk({ preview }: { preview: Preview }) {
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
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function runDemo(id: string, name: string) {
    prepare(name);
    void audit.start({ inputType: "text", presetId: id });
  }
  function newAudit() {
    audit.reset();
    prepare("");
    requestAnimationFrame(() => document.getElementById("audit-query")?.focus());
  }
  const input = <SmartOmnibox key={inputKey} audit={audit} query={query} onQuery={setQuery} onDemo={runDemo}/>;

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
            <p className="lede">Check viral claims against buyer reviews, local experiences and the people who tried them.</p></>
              : <div className="workspace-head"><h1>Audit desk</h1><button type="button" className="quiet" onClick={newAudit}><ArrowLeft size={15}/> New audit</button></div>}
            {input}
          </section>
          {idle && <button type="button" className="featured" aria-label="Open featured skincare serum demo"
            onClick={() => runDemo(demos[0].id, demos[0].title)}>
            <span className="feature-image">
              <Image src={serumImage} alt="An amber serum bottle photographed on an olive-green surface" fill priority sizes="(max-width: 760px) 100vw, 36vw"/>
              <span className="feature-label"><Focus size={14}/> Featured demo</span>
            </span>
            <span className="feature-caption"><span><small>Product investigation</small><strong>Glass-skin serum</strong></span>
              <span className="open-icon"><ArrowUpRight size={22}/></span></span>
          </button>}
        </div>
        {idle ? <section className="excerpt"><header><h2>Inside the serum audit</h2>
          <span className="tag">Demo evidence</span></header>
          <div className="excerpt-grid"><figure><figcaption>The creator claim</figcaption><blockquote>“{preview.claim}”</blockquote>
            <small>{preview.author}</small></figure>
            <figure><figcaption>The buyer review</figcaption><blockquote>“{preview.review}”</blockquote><small>Sample Amazon review · {preview.rating}/5</small></figure>
            <div className="excerpt-gap"><span>Hype gap</span><strong>{preview.gap}<small> pts</small></strong></div>
          </div></section>
       : <>
        <div role="status" className="sr-only">{audit.status === "complete" ? "Audit complete. The reality audit report is ready." : audit.status}</div>
        {sampleNotice && <p className="sample-notice">{sampleNotice}</p>}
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
