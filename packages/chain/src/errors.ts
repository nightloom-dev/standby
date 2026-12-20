// One plain-English sentence per contract Error variant (line.md §6, quake-registry.md §6).
// Names are unique across the two contracts, so one map serves both.
import { Errors as lineErrors } from "./line.ts";
import { Errors as registryErrors } from "./quake_registry.ts";

export const errorTexts = {
  // line
  NotFound: "This line does not exist.",
  NoHome: "Set a home zone on this line before it can open.",
  NotConfirmed: "That earthquake has not been confirmed by the watchers yet.",
  BelowMagnitude: "The earthquake is weaker than this line's rule requires.",
  BeforeSince: "The earthquake happened before this line's rule started.",
  TooOld: "The earthquake is too old to open this line.",
  BadProof: "The zone proof was not accepted.",
  LineClosed: "This line is not open right now.",
  OverLimit: "This amount is over the line's limit.",
  InsufficientLine: "The payers' caps cannot cover this amount.",
  StaleRate: "The exchange rate is too old; try again in a minute.",
  UnknownCurrency: "A payer's cap uses a currency with no exchange rate.",
  AlreadySettled: "This spend is already settled.",
  // quake-registry
  UnknownWatcher: "This account is not a registered watcher.",
  WrongFeed: "A watcher can only report from its own feed.",
  NoPrimary: "The USGS reading for this earthquake has not arrived yet.",
  Disagree: "The reading differs too much from the USGS reading.",
} as const;

export type ContractErrorName = keyof typeof errorTexts;

/** The text for a contract error name; an unknown name gets a generic sentence. */
export function errorText(name: string): string {
  return (errorTexts as Record<string, string>)[name] ?? "The contract refused this call.";
}

export const contractErrorNames: string[] = [lineErrors, registryErrors].flatMap((e) =>
  Object.values(e).map((v) => v.message),
);
