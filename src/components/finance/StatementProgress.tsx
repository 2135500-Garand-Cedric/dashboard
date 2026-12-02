export default function StatementProgress({
  matched,
  total,
}: {
  matched: number;
  total: number;
}) {
  const percent = total ? Math.round((matched / total) * 100) : 0;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <span className="font-medium text-emerald-500">{matched} matched</span>
        <span className="text-amber-500">
          {Math.max(0, total - matched)} remaining
        </span>
        <span className="tabular-nums text-gray-400">{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Statement matching progress"
        aria-valuemin={0}
        aria-valuemax={total || 1}
        aria-valuenow={matched}
        className="h-2.5 overflow-hidden rounded-full bg-amber-500/15"
      >
        <div
          className="h-full rounded-full bg-emerald-500 transition-[width]"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
