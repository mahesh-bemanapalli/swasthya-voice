import { clearActivity, useActivity, useOnline } from "../lib/activity";
import { WhereBadge } from "./ui";

/** Spec §9.3 — show clearly what ran on-device, in the cloud, offline, or is awaiting confirmation. */
export function ProcessingPanel() {
  const events = useActivity();
  const online = useOnline();
  return (
    <aside className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-stone-800">How this was processed</h3>
        <div className="flex items-center gap-2">
          {!online && <WhereBadge where="offline" />}
          {events.length > 0 && (
            <button className="text-xs text-stone-500 hover:text-stone-800" onClick={clearActivity}>
              Clear
            </button>
          )}
        </div>
      </div>
      {events.length === 0 ? (
        <p className="text-xs text-stone-500">Each step appears here with where it ran: on this device or in the cloud.</p>
      ) : (
        <ol className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
          {events.map((e) => (
            <li key={e.id} className="flex items-start justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className={`font-medium ${e.status === "error" ? "text-rose-700" : "text-stone-800"}`}>
                  {e.task}
                  {e.status === "running" && <span className="ml-1 text-stone-400">…</span>}
                </div>
                <div className="truncate text-stone-500" title={e.detail}>
                  {e.provider}
                  {e.ms !== undefined && ` · ${e.ms < 1000 ? `${e.ms} ms` : `${(e.ms / 1000).toFixed(1)} s`}`}
                  {e.detail && ` · ${e.detail}`}
                </div>
              </div>
              <WhereBadge where={e.where} pulse={e.status === "running"} />
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
