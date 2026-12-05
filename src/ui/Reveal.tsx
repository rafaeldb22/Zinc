import { useEffect, useState } from "react";
import { Markdown } from "./kit";

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Words appear one by one; what has arrived but not yet been "said" stays grey. Becomes plain Markdown once caught up. */
export function Reveal({ text, live, onWikiLink }: { text: string; live: boolean; onWikiLink: (t: string) => void }) {
  const parts = text.split(/(\s+)/), words = Math.ceil(parts.length / 2);
  const [n, setN] = useState(0);
  const skip = reduced();
  const done = !live && n >= words;
  useEffect(() => {
    if (skip || done) return;
    // Larger backlog, bigger steps: the reveal never falls far behind the stream.
    const t = setInterval(() => setN((k) => Math.min(words, k + Math.max(1, Math.ceil((words - k) / 25)))), 40);
    return () => clearInterval(t);
  }, [skip, done, words]);
  if (skip || done) return <Markdown text={text} onWikiLink={onWikiLink} />;
  let w = 0;
  return <div className="whitespace-pre-wrap leading-relaxed">{parts.map((p, i) => (i % 2 ? p : <span key={i} className={w++ < n ? undefined : "text-faint"}>{p}</span>))}</div>;
}
