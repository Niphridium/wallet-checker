import type { GraphPreview } from "@/lib/cases/graph-library";

export function GraphLibraryThumbnail({ preview, ru }: { preview?: GraphPreview; ru: boolean }) {
  const empty = !preview || (!preview.points.length && !preview.notes.length);
  const label = empty ? (ru ? "Нет видимых узлов" : "No visible nodes")
    : preview.partial ? (ru ? "Фрагмент графа" : "Partial graph preview") : (ru ? "Обзор связей" : "Connection overview");
  return <svg viewBox="0 0 112 68" role="img" aria-label={label} className="w-full rounded-lg border border-rule bg-paper">
    <title>{label}</title>
    {empty ? <text x="56" y="38" textAnchor="middle" className="fill-ink-soft text-[10px]">{ru ? "Нет узлов" : "No nodes"}</text> : <>
      {preview.lines.map(([from, to], index) => <line key={index} className="stroke-ink-soft" opacity=".6"
        x1={preview.points[from].x} y1={preview.points[from].y} x2={preview.points[to].x} y2={preview.points[to].y} />)}
      {preview.points.map((node, index) => <circle key={index} cx={node.x} cy={node.y} r={node.anchor ? 3.6 : 2.6}
        className={node.flagged ? "fill-danger" : node.anchor ? "fill-brand" : "fill-ink-soft"} />)}
      {preview.notes.map((note, index) => <rect key={index} x={note.x - 3} y={note.y - 2} width={6} height={4} rx={1} className="fill-warn" />)}
      {preview.partial && <text x="109" y="65" textAnchor="end" className="fill-ink-soft text-[10px]">…</text>}
    </>}
  </svg>;
}
