import { Search, FileText, ListChecks, CalendarDays, Target, Share2, BookOpen, PlusCircle, Brain, Wrench, Loader2, AlertTriangle, type LucideIcon } from "lucide-react";
import type { StepCard, StepIcon } from "../ai/steps";
import { openRef, reportError } from "./store";
import { openOrCreateByTitle } from "./views/Notes";

export const ICON: Record<StepIcon, LucideIcon> = { search: Search, file: FileText, list: ListChecks, calendar: CalendarDays, target: Target, graph: Share2, journal: BookOpen, create: PlusCircle, memory: Brain, tool: Wrench };

export function StepCards({ steps, linked }: { steps: StepCard[]; linked?: boolean }) {
  if (!steps.length) return null;
  return (
    <ul className="z-steps space-y-1.5" aria-label="Pasos del asistente">
      {steps.map((s, n) => {
        const Icon = s.state === "running" ? Loader2 : s.state === "error" ? AlertTriangle : ICON[s.icon];
        return (
          <li key={s.id} data-orb-link={linked ? s.state : undefined} style={{ "--i": Math.min(n, 6) } as React.CSSProperties} className="z-step z-card flex items-start gap-2.5 px-3 py-2 text-xs">
            <span className="z-circle" aria-hidden><Icon size={14} className={s.state === "running" ? "animate-spin motion-reduce:animate-none" : s.state === "error" ? "text-warn" : "text-accent"} /></span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2"><span className="font-medium text-fg">{s.title}</span>{s.ms !== undefined && <span className="font-mono text-[10px] text-faint">{s.ms < 1000 ? `${s.ms} ms` : `${(s.ms / 1000).toFixed(1)} s`}</span>}<span className="sr-only">{s.state === "running" ? "en curso" : s.state === "error" ? "con error" : "completado"}</span></div>
              {s.detail && <div className="text-muted truncate" title={s.detail}>{s.detail}</div>}
              {!!s.links.length && <div className="mt-1 flex flex-wrap gap-1">{s.links.map((l, i) => (
                <button key={i} type="button" onClick={() => (l.ref ? openRef(l.ref) : void openOrCreateByTitle(l.title).catch(reportError))} className="rounded-[3px] border border-line px-1.5 text-[11px] text-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-accent">{l.title}</button>
              ))}</div>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
