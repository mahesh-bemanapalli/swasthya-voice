import { useSyncExternalStore } from "react";

/** Where a task ran — shown to the user (spec §9.3). */
export type Where = "on-device" | "cloud" | "offline" | "awaiting-confirmation";

export interface ActivityEvent {
  id: number;
  task: string;
  where: Where;
  provider: string;
  status: "running" | "done" | "error" | "skipped";
  ms?: number;
  detail?: string;
  at: number;
}

let events: ActivityEvent[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export type FinishFn = (status?: ActivityEvent["status"], detail?: string, update?: Partial<Pick<ActivityEvent, "where" | "provider">>) => void;

export function startActivity(task: string, where: Where, provider: string): FinishFn {
  const id = nextId++;
  const at = Date.now();
  const event: ActivityEvent = { id, task, where, provider, status: "running", at };
  events = [event, ...events].slice(0, 40);
  emit();
  return (status = "done", detail, update) => {
    events = events.map((e) => (e.id === id ? { ...e, ...update, status, detail, ms: Date.now() - at } : e));
    emit();
  };
}

export function logActivity(task: string, where: Where, provider: string, status: ActivityEvent["status"] = "done", detail?: string) {
  startActivity(task, where, provider)(status, detail);
}

export function clearActivity() {
  events = [];
  emit();
}

export function useActivity(): ActivityEvent[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => events,
  );
}

/** Track browser connectivity so the UI can show "Offline" honestly. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (l) => {
      window.addEventListener("online", l);
      window.addEventListener("offline", l);
      return () => {
        window.removeEventListener("online", l);
        window.removeEventListener("offline", l);
      };
    },
    () => navigator.onLine,
  );
}
