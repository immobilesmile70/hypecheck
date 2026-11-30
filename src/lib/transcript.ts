/** Pure transcript helpers shared by the server pipeline and the browser evidence drawer. */

export interface TranscriptSegment {
  text: string;
  startSec: number;
}

export interface TranscriptWindow extends TranscriptSegment {
  /** Higher is more useful as evidence. */
  score: number;
}

const filler = /^(?:\[(?:music|applause|laughter|silence|inaudible|foreign|no audio)\]\s*)+$/i;
const intro = /\b(?:hey (?:guys|everyone)|welcome back|what'?s up|don'?t forget to subscribe|subscribe|like and comment|smash that|thanks for watching|see you (?:in|next)|in this video|today we(?:'re| are) going to|let'?s get (?:in)?to it)\b/i;
const claim = /\b(?:best|perfect|amazing|must[- ](?:have|buy|try)|flawless|incredible|game[- ]changer|revolutionary|premium|advanced|ultimate|guaranteed|100%|long[- ]lasting|superior|unbeatable|no\.?\s*1|#1|battery|charg(?:e|ing)|playtime|sound|audio|bass|noise|cancel(?:lation|ling)?|anc|mic(?:rophone)?|camera|display|screen|performance|speed|quality|durable|waterproof|fit|comfort|price|value|delivery|taste|texture|service|clean|hygiene|portion|wait|ambience)\b/i;
const sponsor = /\b(?:sponsored|discount code|use my code|link in (?:the )?(?:description|bio)|sent this over|paid promotion|partnered with|affiliate link)\b/i;
const numeric = /\b\d+(?:\.\d+)?\s*(?:%|hours?|hrs?|minutes?|mins?|days?|months?|years?|mah|w|watt|gb|mp|hz|stars?|rupees?|rs)\b/i;

function clean(value: string) {
  return value.replace(/\s+/g, " ").replace(/^[-–—•]\s*/, "").trim();
}

function isUsable(value: string) {
  return value.length >= 3 && !filler.test(value) && /[\p{L}\p{N}]/u.test(value);
}

/** Merge adjacent caption fragments into readable windows so the model sees a sentence, not a syllable. */
export function mergeTranscript(segments: TranscriptSegment[], targetChars = 170): TranscriptWindow[] {
  const windows: TranscriptWindow[] = [];
  let current: TranscriptSegment | undefined;
  const flush = () => {
    if (!current) return;
    const text = clean(current.text);
    if (isUsable(text)) {
      const positionPenalty = intro.test(text) ? 18 : 0;
      const lengthBonus = Math.min(12, Math.floor(text.length / 24));
      const score = (claim.test(text) ? 18 : 0) + (sponsor.test(text) ? 26 : 0)
        + (numeric.test(text) ? 10 : 0) + lengthBonus - positionPenalty;
      windows.push({ text, startSec: current.startSec, score });
    }
    current = undefined;
  };
  for (const segment of segments) {
    const text = clean(segment.text);
    if (!isUsable(text) || !Number.isFinite(segment.startSec) || segment.startSec < 0) continue;
    // Keep the greeting out of the claim quote so the evidence starts with the actual statement.
    if (current && intro.test(current.text) && !intro.test(text)) flush();
    if (current && current.text.length + text.length > targetChars && /[.!?]["')\]]?$/.test(current.text)) {
      flush();
    }
    if (!current) current = { text, startSec: segment.startSec };
    else current.text = current.text + (/\s$/.test(current.text) ? "" : " ") + text;
    if (current.text.length >= targetChars * 1.35) flush();
  }
  flush();
  return windows;
}

/** Keep a spread of the whole video: top claim windows plus evenly spaced windows from intro to outro. */
export function sampleTranscript(segments: TranscriptSegment[], max = 6): TranscriptWindow[] {
  const windows = mergeTranscript(segments);
  if (windows.length <= max) return windows;
  const chosen = new Set<number>();
  const ranked = windows.map((window, index) => ({ index, score: window.score }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  // Reserve at least half the budget for timeline coverage instead of only the best claims.
  const best = Math.max(1, Math.min(2, Math.floor(max / 2)));
  for (const { index } of ranked.slice(0, Math.min(best, max))) chosen.add(index);
  // Sample the full timeline instead of letting the opening seconds consume the budget.
  const slots = Math.max(1, max - chosen.size);
  for (let i = 0; i < slots && chosen.size < max; i++) {
    const ratio = slots === 1 ? 0.5 : 0.1 + (0.8 * i) / (slots - 1);
    chosen.add(Math.round(ratio * (windows.length - 1)));
  }
  for (const { index } of ranked) {
    if (chosen.size >= max) break;
    chosen.add(index);
  }
  return [...chosen].sort((a, b) => a - b).slice(0, max).map(index => windows[index]);
}

/** Compact context for ingest/routing without sending the whole caption track. */
export function transcriptContext(segments: TranscriptSegment[], maxChars = 1500) {
  const windows = sampleTranscript(segments, 8);
  let output = "";
  for (const window of windows) {
    const next = (output ? " " : "") + window.text;
    if (output.length + next.length > maxChars) break;
    output += next;
  }
  return output;
}
