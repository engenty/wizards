import { cn, Spinner } from "@engenty/chatviews/react/ui";
import type { RunView } from "@engenty/wizards-shared/run";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { runBase, withBase } from "./env.js";
import { OutputView } from "./outputs";

/** When the step the run stands in started, as the events say it; now where they do not. */
export function startedAt(view: RunView): number {
  const e = [...view.events]
    .reverse()
    .find((ev) => ev.type === "step_started" && ev.stepId === view.step?.id);
  return e ? new Date(e.at).getTime() : Date.now();
}

/** The pictures the step at work is about, photos it looks at and images it has made, newest last. */
export function workPictures(view: RunView): string[] {
  const started = startedAt(view);
  const recent = view.events.filter(
    (ev) =>
      (ev.type === "tool" || ev.type === "info") && new Date(ev.at).getTime() >= started - 500,
  );
  return [...new Set(recent.map((ev) => ev.asset).filter((id): id is string => !!id))];
}

/**
 * Whether the runner has room for the page and the canvas side by side, by its own width: a run
 * in a narrow pane of a wide window is one column. `ref` goes on the runner's outermost element.
 */
export function useRoomBeside(): [(element: HTMLElement | null) => void, boolean] {
  const [element, ref] = useState<HTMLElement | null>(null);
  const [room, setRoom] = useState(false);
  useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width >= 760));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [ref, room];
}

/** Where on the canvas the page puts the results it shows; null while there is no canvas. */
export const CanvasSlot = createContext<HTMLElement | null>(null);

/** What a review or the result shows: on the canvas where there is one, else where it stands. */
export function OnCanvas({ children }: { children: ReactNode }) {
  const slot = useContext(CanvasSlot);
  return slot ? createPortal(children, slot) : children;
}

/**
 * What the canvas shows beside this page: the step at work, where it is one of the canvas's, and
 * the results made so far. `onPage`: the page is a review or the result, whose own results go
 * on top of the canvas, so they are left out here. Null where there is nothing to show yet.
 */
export function canvasOf(view: RunView, onPage: boolean) {
  const canvas = view.canvas;
  if (!canvas) {
    return null;
  }
  const working = view.status === "running" && canvas.working === view.step?.id && view.step;
  const there = new Set(onPage ? view.shown.map((x) => x.step.id) : []);
  // The latest work stands on top.
  const made = canvas.shown.filter((x) => !there.has(x.step.id)).reverse();
  return working || made.length || there.size
    ? { title: canvas.title, working: working || null, made }
    : null;
}

const HEADING = "mb-2 font-medium text-[0.8125rem] text-ink-3 uppercase tracking-[0.06em]";

/** The pane beside a run: what the wizard is making, and what it has made so far. */
export function Canvas({
  view,
  parts,
  slot,
}: {
  view: RunView;
  parts: NonNullable<ReturnType<typeof canvasOf>>;
  /** Takes the element the page's own results are drawn in. */
  slot: (element: HTMLElement | null) => void;
}) {
  const pictures = parts.working ? workPictures(view) : [];
  return (
    <aside className="sticky top-6 flex max-h-[calc(100dvh-3rem)] flex-col gap-8 self-start overflow-y-auto rounded-2xl bg-paper-2 p-6 ring-1 ring-border-soft">
      {parts.title ? (
        <h2 className="font-display font-semibold text-[1.0625rem] tracking-tight">
          {parts.title}
        </h2>
      ) : null}
      <div ref={slot} className="flex flex-col gap-6 empty:hidden" />
      {parts.working ? (
        <section>
          <h3 className={cn(HEADING, "flex items-center gap-2")}>
            <Spinner className="size-3.5" /> {parts.working.title}
          </h3>
          {pictures.length ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3">
              {pictures.map((id) => (
                <img
                  key={id}
                  src={withBase(`${runBase(view.id)}/assets/${id}`)}
                  alt=""
                  className="w-full animate-rise rounded-xl bg-paper object-cover ring-1 ring-border-soft"
                />
              ))}
            </div>
          ) : (
            <div className="h-40 animate-breathe rounded-xl bg-paper ring-1 ring-border-soft" />
          )}
        </section>
      ) : null}
      {parts.made.map(({ step, output }) => (
        <section key={step.id}>
          <h3 className={HEADING}>{step.title}</h3>
          <OutputView base={runBase(view.id)} step={step} output={output} />
        </section>
      ))}
    </aside>
  );
}
