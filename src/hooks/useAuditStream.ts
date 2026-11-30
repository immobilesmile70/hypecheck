"use client";

import { useEffect, useRef, useState } from "react";
import { AuditStreamEventSchema, type AuditReport, type AuditRequest, type AuditStreamEvent, type RouterPlan } from "@/types/audit";

type Stage = Extract<AuditStreamEvent, { type: "stage" }>;
type Fallback = Extract<AuditStreamEvent, { type: "fallback_required" }>;
type Status = "idle" | "uploading" | "streaming" | "fallback" | "complete" | "error";

interface AuditState {
  status: Status;
  stages: Stage[];
  routerPlan: RouterPlan | null;
  fallbackPrompt: Fallback | null;
  report: AuditReport | null;
  error: string | null;
}

const initial: AuditState = { status: "idle", stages: [], routerPlan: null, fallbackPrompt: null, report: null, error: null };

/** The API sends one JSON data line per event. Network chunks may split a line or a UTF-8 character. */
export async function* readAuditEvents(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      const lines = (buffer + decoder.decode(value, { stream: !done })).split("\n");
      buffer = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (line.startsWith("data:")) {
          yield AuditStreamEventSchema.parse(JSON.parse(line.slice(5).trim()));
        }
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function responseError(response: Response, fallback: string) {
  const data = await response.json().catch(() => null);
  return new Error(typeof data?.error === "string" ? data.error : fallback);
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string"
      ? resolve(reader.result)
      : reject(new Error("Could not read screenshot data."));
    reader.onerror = () => reject(new Error("Could not read screenshot data."));
    reader.readAsDataURL(file);
  });
}

async function uploadScreenshot(file: File, signal: AbortSignal): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const upload = await fetch("/api/upload", { method: "POST", body: form, signal }).catch(() => null);
  if (upload?.ok) {
    const { imageUrl } = await upload.json();
    if (typeof imageUrl === "string" && /^https?:\/\//i.test(imageUrl)) return imageUrl;
  }
  if (!upload || upload.status === 503 || upload.status === 502) {
    return readAsDataUrl(file);
  }
  throw await responseError(upload, "Screenshot upload failed. Please try again.");
}

export function useAuditStream() {
  const [state, setState] = useState<AuditState>(initial);
  const active = useRef<AbortController | null>(null);
  const uploaded = useRef<{ file: File; imageUrl: string } | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function reset() {
    active.current?.abort();
    active.current = null;
    uploaded.current = null;
    setState(initial);
  }

  async function start(input: AuditRequest, screenshot?: File) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const previousUpload = uploaded.current;
    const previousUrl = previousUpload?.file === screenshot ? previousUpload?.imageUrl : undefined;
    setState({ ...initial, status: screenshot && !previousUrl ? "uploading" : "streaming" });
    try {
      let payload = input;
      if (screenshot) {
        const imageUrl = previousUrl ?? await uploadScreenshot(screenshot, signal);
        signal.throwIfAborted();
        uploaded.current = { file: screenshot, imageUrl };
        payload = { ...input, inputType: "screenshot", imageUrl };
        if (!previousUrl) setState({ ...initial, status: "streaming" });
      }
      const response = await fetch("/api/audit", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify(payload), signal,
      });
      if (!response.ok) throw await responseError(response, "Could not start the audit. Please try again.");
      if (!response.body) throw new Error("The audit stream is unavailable. Please try again.");
      for await (const event of readAuditEvents(response.body)) {
        signal.throwIfAborted();
        switch (event.type) {
          case "stage":
            setState(previous => {
              const stages = [...previous.stages];
              const index = stages.findIndex(stage => stage.stage === event.stage && stage.source === event.source);
              if (index < 0) stages.push(event);
              else stages[index] = event;
              return { ...previous, stages };
            });
            break;
          case "router":
            setState(previous => ({ ...previous, routerPlan: event.plan }));
            break;
          case "fallback_required":
            setState(previous => ({ ...previous, status: "fallback", fallbackPrompt: event }));
            return;
          case "result":
            setState(previous => ({ ...previous, status: "complete", report: event.report }));
            return;
          case "error":
            throw new Error(event.message);
        }
      }
      throw new Error("The connection closed before the verdict arrived. Run the audit again.");
    } catch (cause) {
      if (!signal.aborted) setState(previous => ({ ...previous, status: "error",
        error: cause instanceof Error && cause.name !== "ZodError" && cause.name !== "SyntaxError"
          ? cause.message : "The audit returned an unreadable response. Please try again." }));
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  return { ...state, start, reset };
}

export type AuditClient = ReturnType<typeof useAuditStream>;
