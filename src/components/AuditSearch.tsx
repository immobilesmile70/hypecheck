import { Search, Sparkle, Upload } from "lucide-react";
import type { CSSProperties } from "react";

const searchNotes = ["Following the paper trail", "Peeking past the pitch", "Looking for the receipts"];

export function AuditSearch({ uploading }: { uploading: boolean }) {
  const Icon = uploading ? Upload : Search;
  return <div className="audit-search">
    <div className="search-copy">
      <h2>{uploading ? "Uploading" : "Searching"}<span className="search-dots" aria-hidden="true">
        <i>.</i><i>.</i><i>.</i>
      </span></h2>
      {uploading ? <p>Getting your screenshot ready</p> : <div className="search-notes" aria-hidden="true">
        {searchNotes.map((note, index) => <span key={note} style={{ animationDelay: index * 3 + "s" }}>{note}</span>)}
      </div>}
    </div>
    <div className="search-art" aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) =>
        <i key={i} className="search-contour" style={{ "--turn": i } as CSSProperties}/>)}
      <span className="search-lens"><Icon size={40} strokeWidth={1.6}/></span>
      <Sparkle className="search-spark" size={22} strokeWidth={1.4}/>
    </div>
  </div>;
}
