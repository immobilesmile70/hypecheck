"use client";

import { useState } from "react";
import { AuditStreamEventSchema, type AuditReport } from "@/types/audit";

export default function Home() {
  const [running, setRunning] = useState(false);
  const [stages, setStages] = useState<string[]>([]);
  const [report, setReport] = useState<AuditReport | null>(null);
  const [error, setError] = useState("");

  async function runSample() {
    setRunning(true);
    setStages([]);
    setReport(null);
    setError("");
    try {
      const response = await fetch("/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inputType: "text", presetId: "sample-product" }),
      });
      if (!response.ok || !response.body) throw new Error("Could not open the audit stream.");
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let complete = false;
      while (!complete) {
        const { done, value } = await reader.read();
        if (done) throw new Error("The stream ended before the report arrived.");
        const frames = (buffer + value).split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          if (!frame.startsWith("data: ")) continue;
          const event = AuditStreamEventSchema.parse(JSON.parse(frame.slice(6)));
          if (event.type === "stage") setStages((previous) => [...previous, event.detail]);
          if (event.type === "error") throw new Error(event.message);
          if (event.type === "result") {
            setReport(event.report);
            complete = true;
          }
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The audit could not finish.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-6 py-16 sm:py-28">
      <h1 className="text-5xl font-black tracking-tighter sm:text-7xl">HYPECHECK</h1>
      <p className="mt-5 max-w-md text-lg text-stone-300">
        Compare the pitch with the reviews. Try a fictional earbud audit using a saved report.
      </p>
      <button type="button" onClick={runSample} disabled={running}
        className="mt-8 cursor-pointer rounded-sm bg-lime-300 px-5 py-3 font-semibold text-stone-950 disabled:opacity-60">
        {running ? "Running sample…" : "Run sample audit"}
      </button>
      <div aria-live="polite" className="mt-8">
        <ol className="space-y-1 text-stone-300">{stages.map((detail) => <li key={detail}>{detail}</li>)}</ol>
        {error && <p role="alert">{error}</p>}
        {report && (
          <section className="mt-6 border-t border-stone-600 pt-6">
            <p className="font-mono text-sm text-lime-300">{report.verdictLabel}</p>
            <h2 className="my-2 text-2xl font-bold">{report.entityName}</h2>
            <p>{report.verdictSummary}</p>
          </section>
        )}
      </div>
    </main>
  );
}
