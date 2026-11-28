import type { ReactNode } from "react";
import type { Where } from "../lib/activity";

export function Card({ title, actions, children, className = "" }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5 ${className}`}>
      {(title || actions) && (
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-base font-semibold text-stone-800">{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Button({
  children,
  onClick,
  variant = "primary",
  disabled,
  className = "",
  type = "button",
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  disabled?: boolean;
  className?: string;
  type?: "button" | "submit";
  title?: string;
}) {
  const styles = {
    primary: "bg-teal-700 text-white hover:bg-teal-800 disabled:bg-stone-300",
    secondary: "border border-stone-300 bg-white text-stone-800 hover:bg-stone-50 disabled:text-stone-400",
    ghost: "text-teal-800 hover:bg-teal-50 disabled:text-stone-400",
    danger: "bg-rose-600 text-white hover:bg-rose-700 disabled:bg-stone-300",
  }[variant];
  return (
    <button type={type} title={title} onClick={onClick} disabled={disabled} className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed ${styles} ${className}`}>
      {children}
    </button>
  );
}

const WHERE_STYLE: Record<Where, { label: string; cls: string; dot: string }> = {
  "on-device": { label: "On-device", cls: "bg-emerald-50 text-emerald-800 ring-emerald-200", dot: "bg-emerald-500" },
  cloud: { label: "Cloud", cls: "bg-sky-50 text-sky-800 ring-sky-200", dot: "bg-sky-500" },
  offline: { label: "Offline", cls: "bg-stone-100 text-stone-700 ring-stone-300", dot: "bg-stone-500" },
  "awaiting-confirmation": { label: "Awaiting confirmation", cls: "bg-amber-50 text-amber-800 ring-amber-200", dot: "bg-amber-500" },
};

export function WhereBadge({ where, pulse }: { where: Where; pulse?: boolean }) {
  const s = WHERE_STYLE[where];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${s.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot} ${pulse ? "animate-pulse" : ""}`} />
      {s.label}
    </span>
  );
}

export function Pill({ children, tone = "stone" }: { children: ReactNode; tone?: "stone" | "amber" | "rose" | "teal" | "sky" }) {
  const cls = {
    stone: "bg-stone-100 text-stone-700",
    amber: "bg-amber-100 text-amber-900",
    rose: "bg-rose-100 text-rose-800",
    teal: "bg-teal-100 text-teal-900",
    sky: "bg-sky-100 text-sky-900",
  }[tone];
  return <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ${cls}`}>{children}</span>;
}

export function Notice({ tone = "amber", children }: { tone?: "amber" | "rose" | "sky" | "stone"; children: ReactNode }) {
  const cls = {
    amber: "border-amber-200 bg-amber-50 text-amber-900",
    rose: "border-rose-300 bg-rose-50 text-rose-900",
    sky: "border-sky-200 bg-sky-50 text-sky-900",
    stone: "border-stone-200 bg-stone-50 text-stone-700",
  }[tone];
  return <div className={`rounded-xl border px-3 py-2 text-sm ${cls}`}>{children}</div>;
}

export function Spinner() {
  return <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />;
}
