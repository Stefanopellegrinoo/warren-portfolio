"use client";

import { CandlestickChart, List, Sparkles } from "lucide-react";
import { assistantOpener, useAssistantBusy, useAssistantOpen } from "@/components/assistant/open-state";
import { TimeframePicker } from "@/components/trading/chart/TimeframeSelector";
import { IndicatorMenu } from "@/components/trading/chart/IndicatorMenu";
import { barButton } from "@/components/trading/ui";
import { cn } from "@/lib/utils";
import type { View } from "./Header";

/**
 * The phone's tool bar under the chart, in thumb reach (odd/tasks/grafico-espacio.md S3). The
 * drawing controls belong to the chart, which draws them into `drawingSlot`. The list view only
 * needs the way back.
 */
export function PhoneBar({ view, onViewChange, drawingSlot }: {
  view: View;
  onViewChange: (v: View) => void;
  drawingSlot: (el: HTMLDivElement | null) => void;
}) {
  const chart = view === "chart";
  const Icon = chart ? List : CandlestickChart;
  // Gráficos draws no shell header on a phone, so the assistant opens from here (odd/tasks/ai-experience.md T2c).
  const [assistantOpen, setAssistantOpen] = useAssistantOpen();
  const streaming = useAssistantBusy() && !assistantOpen;

  return (
    <div role="toolbar" aria-label="Herramientas del gráfico" data-phone-bar className="relative flex shrink-0 border-t border-line bg-surface px-1 pb-[env(safe-area-inset-bottom)] min-[820px]:hidden">
      {chart && <TimeframePicker className={barButton} />}
      <div ref={drawingSlot} className={cn("flex flex-[2]", !chart && "hidden")} />
      {chart && <IndicatorMenu stacked />}
      <button
        type="button"
        className={cn(barButton, "relative")}
        aria-label={streaming ? "Preguntar al asistente (respondiendo)" : "Preguntar al asistente"}
        aria-controls="assistant-panel"
        aria-expanded={assistantOpen}
        onClick={(e) => {
          if (!assistantOpen) assistantOpener.current = e.currentTarget;
          setAssistantOpen(!assistantOpen);
          if (assistantOpen) assistantOpener.current?.focus();
        }}
      >
        <Sparkles className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
        Asistente
        {streaming && <span data-streaming aria-hidden="true" className="absolute right-1/4 top-2.5 h-2 w-2 rounded-full bg-accent" />}
      </button>
      <button type="button" className={barButton} onClick={() => onViewChange(chart ? "list" : "chart")}>
        <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
        {chart ? "Lista" : "Gráfico"}
      </button>
    </div>
  );
}
