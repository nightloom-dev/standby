// Buttons, option rows (tabs and segmented filters) and form fields.
import { TriangleExclamationPoint } from "lucide-react";
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  useId,
} from "react";
import "./controls.css";

type Tone = "default" | "primary" | "ghost";

/** The classes of a button, for an anchor that must look like one. */
export function buttonClass(tone: Tone = "default", small = false): string {
  return ["button", tone === "default" ? "" : `button--${tone}`, small ? "button--small" : ""]
    .filter(Boolean)
    .join(" ");
}

export function Button({
  tone = "default",
  small = false,
  busy = false,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; small?: boolean; busy?: boolean }) {
  return (
    <button type="button" {...props} className={buttonClass(tone, small)} disabled={props.disabled === true || busy}>
      {busy ? <span className="button__spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export type Option<T extends string> = { value: T; label: string; count?: number };

/** Arrow keys move along the row and choose, as in a native tab list or radio group. */
function onArrowKeys<T extends string>(
  event: KeyboardEvent<HTMLButtonElement>,
  items: Option<T>[],
  value: T,
  onChange: (value: T) => void,
): void {
  const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  if (step === 0) return;
  event.preventDefault();
  const index = items.findIndex((item) => item.value === value);
  const next = (index + step + items.length) % items.length;
  const item = items[next];
  if (!item) return;
  onChange(item.value);
  const sibling = event.currentTarget.parentElement?.children[next];
  if (sibling instanceof HTMLElement) sibling.focus();
}

type OptionsProps<T extends string> = {
  items: Option<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Names the row for assistive technology. */
  label: string;
};

/** Tabs own panels: pair each with a `TabPanel` that has the same `name`. */
export function Tabs<T extends string>({ items, value, onChange, label, name }: OptionsProps<T> & { name: string }) {
  return (
    <div className="options options--tabs" role="tablist" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          className="option"
          id={`${name}-tab-${item.value}`}
          aria-controls={`${name}-panel-${item.value}`}
          aria-selected={item.value === value}
          tabIndex={item.value === value ? 0 : -1}
          onClick={() => onChange(item.value)}
          onKeyDown={(event) => onArrowKeys(event, items, value, onChange)}
        >
          {item.label}
          {item.count === undefined ? null : <span className="option__count">{item.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function TabPanel({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`${name}-panel-${value}`} aria-labelledby={`${name}-tab-${value}`} className="rise">
      {children}
    </div>
  );
}

/** A filter with a few exclusive values, in one pill. */
export function Segments<T extends string>({ items, value, onChange, label }: OptionsProps<T>) {
  return (
    <div className="options options--segments" role="radiogroup" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="radio"
          className="option"
          aria-checked={item.value === value}
          tabIndex={item.value === value ? 0 : -1}
          onClick={() => onChange(item.value)}
          onKeyDown={(event) => onArrowKeys(event, items, value, onChange)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/** A labelled input. `error` replaces the hint and marks the input invalid as the user types. */
export function Field({
  label,
  hint,
  error,
  prefix,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "prefix"> & {
  label: string;
  hint?: string;
  error?: string | null;
  prefix?: string;
}) {
  const id = useId();
  const invalid = error !== undefined && error !== null;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="field__frame">
        {prefix === undefined ? null : <span className="field__affix">{prefix}</span>}
        <input {...props} id={id} aria-invalid={invalid} aria-describedby={`${id}-note`} />
      </div>
      <p id={`${id}-note`} className={invalid ? "field__note field__note--error" : "field__note"} aria-live="polite">
        {invalid ? (
          <>
            <TriangleExclamationPoint size={14} aria-hidden="true" />
            {error}
          </>
        ) : (
          hint
        )}
      </p>
    </div>
  );
}

/** A labelled native select in the same frame as a field. */
export function Select({
  label,
  hint,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="field__frame">
        <select {...props} id={id} aria-describedby={hint === undefined ? undefined : `${id}-note`}>
          {children}
        </select>
      </div>
      {hint === undefined ? null : (
        <p id={`${id}-note`} className="field__note">
          {hint}
        </p>
      )}
    </div>
  );
}

/** A native checkbox with its label beside it. */
export function Checkbox({ label, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode }) {
  return (
    <label className="check">
      <input {...props} type="checkbox" />
      <span>{label}</span>
    </label>
  );
}
