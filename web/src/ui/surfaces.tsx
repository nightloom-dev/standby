// Cards, chips, skeletons, empty states and the summary bar.
import { Check, Circle, LoaderCircle, X } from "lucide-react";
import { type CSSProperties, type HTMLAttributes, type ReactNode, useEffect, useRef } from "react";
import "./surfaces.css";

export function Card({
  tight = false,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { tight?: boolean }) {
  const classes = ["card", tight ? "card--tight" : "", className ?? ""].filter(Boolean).join(" ");
  return <div {...props} className={classes} />;
}

export type ChipTone = "neutral" | "ok" | "pend" | "warn" | "accent" | "off";

/** A status. Give it an icon: the tone alone must not carry the meaning. */
export function Chip({ tone = "neutral", icon, children }: { tone?: ChipTone; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={tone === "neutral" ? "chip" : `chip chip--${tone}`}>
      {icon}
      {children}
    </span>
  );
}

/** A loading state: one live region, busy and named; the skeletons inside are hidden from assistive tech. */
export function Busy({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={className}>
      {children}
    </div>
  );
}

/** A block standing where content will be. Sizes are CSS lengths. */
export function Skeleton({ width = "100%", height = "1em" }: { width?: string; height?: string }) {
  const style: CSSProperties = { width, height };
  return <span className="skeleton" style={style} aria-hidden="true" />;
}

/** What a screen shows when there is nothing to show, and why. */
export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty rise">
      <span className="empty__icon" aria-hidden="true">
        {icon}
      </span>
      <h2 className="empty__title">{title}</h2>
      <p className="empty__body">{children}</p>
      {action === undefined ? null : <div className="empty__action">{action}</div>}
    </div>
  );
}

/** The bar on top of a screen: the trace, then up to four `Stat`s. */
export function SummaryBar({ label, trace, children }: { label: string; trace: ReactNode; children: ReactNode }) {
  return (
    <section className="summary rise" aria-label={label}>
      <div className="summary__trace">{trace}</div>
      <dl className="summary__stats">{children}</dl>
    </section>
  );
}

export function Stat({
  label,
  value,
  unit,
  note,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  note?: ReactNode;
}) {
  return (
    <div className="stat">
      <dt className="label">{label}</dt>
      <dd className="stat__value">
        {value}
        {unit === undefined ? null : <span className="stat__unit">{unit}</span>}
      </dd>
      {note === undefined ? null : <dd className="stat__note">{note}</dd>}
    </div>
  );
}

/** A card's title that takes focus when it appears, so a keyboard or screen reader user lands on the new step. */
export function StepTitle({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <h2 ref={ref} tabIndex={-1} className="card__title step-title">
      {children}
    </h2>
  );
}

export type StepState = "todo" | "busy" | "done" | "failed";

const STEP_ICON = { todo: Circle, busy: LoaderCircle, done: Check, failed: X };
const STEP_SAYS = { todo: "to do", busy: "in progress", done: "done", failed: "failed" };

/** A short process, one line per step, each with its state in an icon and in words. */
export function Steps({ items, label }: { items: { label: string; state: StepState }[]; label: string }) {
  return (
    <ol className="steps" aria-label={label}>
      {items.map((item) => {
        const Icon = STEP_ICON[item.state];
        return (
          <li key={item.label} className={`steps__item steps__item--${item.state}`}>
            <Icon size={16} aria-hidden="true" />
            <span>
              {item.label}
              <span className="sr-only">, {STEP_SAYS[item.state]}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
