export type MonaChoice = { label: string; detail: string; heading: string };

export type MonaCue = { text: string; docId: string; title: string; choices: MonaChoice[] };

export function cueMona(cue: MonaCue) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("l12-mona-cue", { detail: cue }));
}

/** One short line for the bubble. The sections travel with the cue for the chat. */
export function docCue(doc: { id: string; title: string; summary: string; text: string }): MonaCue {
  const summary = (doc.summary || firstGraf(doc.text) || "This is one of the Argus notes.").replace(/\s+/g, " ").trim();
  const choices = sections(doc.text).slice(0, 4);
  if (!choices.length) choices.push({ label: "More detail", heading: doc.title, detail: summary });
  return { text: oneLine(summary), docId: doc.id, title: doc.title, choices };
}

const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "what", "how", "does", "about", "tell", "into", "your"]);

/** Pick the section a question is about, using the heading words. */
export function matchCue(text: string, cue: MonaCue | null): MonaChoice | null {
  if (!cue) return null;
  const q = text.toLowerCase();
  let best: MonaChoice | null = null;
  let score = 0;
  for (const choice of cue.choices) {
    const label = choice.label.toLowerCase();
    let hits = q.includes(label) ? 3 : 0;
    const words = `${choice.label} ${choice.heading}`.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 3 && !STOP.has(word));
    for (const word of words) if (q.includes(word)) hits += 1;
    if (hits > score) {
      score = hits;
      best = choice;
    }
  }
  return score >= 1 ? best : null;
}

function oneLine(summary: string) {
  const sentence = summary.split(/(?<=[.!?])\s/)[0] || summary;
  const line = sentence.replace(/\s+/g, " ").trim();
  return line.length > 88 ? `${line.slice(0, 85)}…` : line;
}

function firstGraf(text: string) {
  const line = text
    .split("\n")
    .map((row) => row.trim())
    .find((row) => row && !row.startsWith("#") && !row.startsWith("|") && !row.startsWith("```") && !row.startsWith("-"));
  return (line || "").replace(/[*_`]/g, "");
}

function sections(text: string): MonaChoice[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: MonaChoice[] = [];
  for (let i = 0; i < lines.length; i++) {
    const head = /^(#{2,3})\s+(.+)/.exec(lines[i]);
    if (!head) continue;
    const heading = head[2].replace(/[*_`]/g, "").trim();
    const buf: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (/^#{1,3}\s/.test(lines[j])) break;
      const row = lines[j].trim();
      if (!row || row.startsWith("```") || row.startsWith("|")) continue;
      buf.push(row.replace(/^[-*]\s+/, ""));
      if (buf.join(" ").length > 520) break;
    }
    const detail = buf.join(" ").replace(/[*_`#]/g, "").replace(/\s+/g, " ").trim();
    if (!detail) continue;
    out.push({ label: heading.slice(0, 40), heading, detail: detail.slice(0, 520) });
  }
  return out;
}
