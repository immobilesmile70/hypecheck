"use client";

import Image from "next/image";
import { ArrowRight, Camera, Headphones, Paperclip, Search, Wheat, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AuditClient } from "@/hooks/useAuditStream";
import { demos, describeInput } from "./auditDisplay";

interface Props {
  audit: AuditClient;
  query: string;
  onQuery: (value: string) => void;
  onSubmitAudit: () => void;
  onDemo: (id: string, title: string) => void;
  showDemos?: boolean;
}

const icons = [Wheat, Headphones];

export function SmartOmnibox({ audit, query, onQuery, onDemo, onSubmitAudit, showDemos = true }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [attachment, setAttachment] = useState<{ file: File; url: string } | null>(null);
  const [issue, setIssue] = useState("");
  const [dragging, setDragging] = useState(false);
  const detected = describeInput(query);
  const fallback = audit.fallbackPrompt;
  useEffect(() => () => { if (attachment) URL.revokeObjectURL(attachment.url); }, [attachment]);

  function attach(file?: File) {
    setDragging(false);
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || !file.size || file.size > 5 * 1024 * 1024) {
      setIssue("Choose a PNG, JPEG or WebP screenshot of 5 MB or less.");
      return;
    }
    setIssue("");
    setAttachment({ file, url: URL.createObjectURL(file) });
    field.current?.focus();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!detected.query && !attachment) {
      setIssue("Enter a product or place name, paste a link, or attach a screenshot.");
      field.current?.focus();
      return;
    }
    setIssue("");
    onSubmitAudit();
    void audit.start({ inputType: attachment ? "screenshot" : detected.inputType, query: detected.query || undefined }, attachment?.file);
  }

  return <div className="omnibox" onPaste={event => {
    const item = Array.from(event.clipboardData.items).find(item => item.type.startsWith("image/"));
    if (item) { event.preventDefault(); attach(item.getAsFile() ?? undefined); }
  }} onDragOver={event => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
    onDrop={event => { event.preventDefault(); attach(event.dataTransfer.files[0]); }}>
    <form onSubmit={submit}>
      <div className="field-label">
        <label htmlFor="audit-query">Audit input</label>
        {(query.trim() || attachment) && <span className="input-type">{attachment ? "Screenshot Attached" : detected.label}</span>}
      </div>
      <div className={"input-shell" + (dragging ? " dragging" : "")}>
        <Search aria-hidden="true" size={19} />
        <input id="audit-query" ref={field} value={query} maxLength={4000} autoComplete="off"
          placeholder="Name, Flipkart or Maps link" onChange={event => { onQuery(event.target.value); setIssue(""); }}
          aria-describedby="upload-hint" />
        <button type="button" className="attach-button" title="Attach a screenshot" aria-label="Attach a screenshot"
          onClick={() => picker.current?.click()}><Paperclip size={18} /></button>
        <button className="primary" type="submit">Run audit <ArrowRight size={17} /></button>
      </div>
      <input ref={picker} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label="Screenshot file"
        onChange={event => { attach(event.target.files?.[0]); event.target.value = ""; }} />
      {attachment && <div className="attachment">
        <Image alt="Attached screenshot preview" src={attachment.url} width={48} height={48} unoptimized />
        <span>{attachment.file.name || "Pasted screenshot"}</span>
        <button type="button" aria-label="Remove screenshot" onClick={() => setAttachment(null)}><X size={16} /></button>
      </div>}
      <p className="upload-hint" id="upload-hint"><Camera size={14} /> Drop a screenshot or paste with Ctrl / ⌘ + V</p>
    </form>
    {fallback && <div className="fallback" role="status">
      <p>{fallback.reason}</p>
      {fallback.suggestedAction === "upload_screenshot"
        ? <button type="button" onClick={() => picker.current?.click()}>Choose a screenshot <Paperclip size={15}/></button>
        : <button type="button" onClick={() => { field.current?.focus(); field.current?.select(); }}>Enter a name <ArrowRight size={15}/></button>}
    </div>}
    {(issue || audit.error) && <p className="input-error" role="alert">{issue || audit.error}</p>}
    {showDemos && <div id="demo-files" className="demo-files">
      <span className="field-label">Try a saved demo</span>
      <div className="demo-list">{demos.map((demo, index) => {
        const Icon = icons[index];
        return <button type="button" key={demo.id} onClick={() => onDemo(demo.id, demo.title)}>
          <Icon size={16} /><span>{demo.title}<small>{demo.kind}</small></span>
        </button>;
      })}</div>
    </div>}
  </div>;
}
