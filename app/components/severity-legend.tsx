import { SEVERITY_LEGEND_GRADIENT } from "@/app/components/insights-shared";

/**
 * The caption for the severity ramp.
 *
 * A continuous strip rather than five labelled bands, because the ramp is
 * interpolated and normalised per chart: there are no fixed thresholds to name,
 * and printing some would state cut-offs the data does not have. It says which
 * END means what, which is the whole of what the colour encodes — the value
 * itself is on the axis and in the tooltip.
 */
export function SeverityLegend({ className = "" }: { className?: string }) {
  return (
    <div className={`mt-2 flex items-center gap-2 text-[11px] text-slate-500 ${className}`}>
      <span>less need</span>
      <span
        aria-hidden
        className="h-1.5 w-24 flex-none"
        style={{ background: SEVERITY_LEGEND_GRADIENT }}
      />
      <span>more need</span>
      <span className="text-slate-400">· shading ranks within this chart only</span>
    </div>
  );
}
