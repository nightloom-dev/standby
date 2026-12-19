// The app's router: History API, a handful of routes, and the query string as screen state
// (selected quake, days, tab). Small enough that a routing library would be more code to learn
// than this file is to read.
import {
  type AnchorHTMLAttributes,
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useMemo,
  useSyncExternalStore,
} from "react";

export type Route =
  | { name: "feed" }
  | { name: "line"; lineId: number }
  | { name: "mom" }
  | { name: "join"; lineId: number }
  | { name: "newLine" }
  | { name: "notFound" };

/** A line id of the path: a `u32` that counts from 1 (line.md §1), written without a leading zero. */
function lineIdOf(segment: string | undefined): number | null {
  if (segment === undefined || !/^[1-9]\d{0,9}$/.test(segment)) return null;
  const id = Number(segment);
  return id <= 0xffff_ffff ? id : null;
}

/** The route of a pathname. `base` is the prefix the app is mounted under ("" or "/preview"). */
export function parseRoute(pathname: string, base = ""): Route {
  const inside = pathname === base || pathname.startsWith(`${base}/`);
  if (!inside) return { name: "notFound" };
  const segments = pathname.slice(base.length).split("/").filter(Boolean);
  const [first, second, ...rest] = segments;
  if (first === undefined) return { name: "feed" };
  if (rest.length > 0) return { name: "notFound" };
  if (first === "mom" && second === undefined) return { name: "mom" };
  if (first === "family" && second === "new") return { name: "newLine" };
  const lineId = lineIdOf(second);
  if (first === "line" && lineId !== null) return { name: "line", lineId };
  if (first === "join" && lineId !== null) return { name: "join", lineId };
  return { name: "notFound" };
}

/** The path of a route, without the base. */
export function routePath(route: Exclude<Route, { name: "notFound" }>): string {
  switch (route.name) {
    case "feed":
      return "/";
    case "line":
      return `/line/${route.lineId}`;
    case "mom":
      return "/mom";
    case "join":
      return `/join/${route.lineId}`;
    case "newLine":
      return "/family/new";
  }
}

/** A query string with some keys set and others (null) removed: "?days=3", or "" when empty. */
export function withQuery(search: string, changes: Record<string, string | null>): string {
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

const BaseContext = createContext("");

/** Mounts the app under `base`: "" in production, "/preview" for the fixture entry. */
export function Router({ base = "", children }: { base?: string; children: ReactNode }) {
  return <BaseContext value={base}>{children}</BaseContext>;
}

function subscribe(notify: () => void): () => void {
  window.addEventListener("popstate", notify);
  return () => window.removeEventListener("popstate", notify);
}

const currentUrl = (): string => window.location.pathname + window.location.search;

function go(href: string, replace: boolean): void {
  const samePage = href.split("?")[0] === window.location.pathname;
  if (replace) window.history.replaceState(null, "", href);
  else window.history.pushState(null, "", href);
  window.dispatchEvent(new PopStateEvent("popstate"));
  if (!samePage) window.scrollTo(0, 0);
}

export function useRouter() {
  const base = useContext(BaseContext);
  const url = useSyncExternalStore(subscribe, currentUrl);
  return useMemo(() => {
    const [pathname = "/", search = ""] = url.split("?");
    return {
      route: parseRoute(pathname, base),
      query: new URLSearchParams(search),
      /** The address of a route, with the base, for an `href`. */
      href: (route: Exclude<Route, { name: "notFound" }>, query: Record<string, string> = {}): string =>
        base + routePath(route) + withQuery("", query),
      navigate: (href: string): void => go(href, false),
      /** Changes screen state in place: no new history entry, so Back leaves the screen. */
      setQuery: (changes: Record<string, string | null>): void =>
        go(pathname + withQuery(search, changes), true),
    };
  }, [url, base]);
}

/** An in-app link: a real anchor, so open-in-new-tab and copy-link work; a plain click does not reload. */
export function Link({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const handle = (event: MouseEvent<HTMLAnchorElement>): void => {
    onClick?.(event);
    const plain = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
    if (event.defaultPrevented || !plain) return;
    event.preventDefault();
    go(href, false);
  };
  return <a {...rest} href={href} onClick={handle} />;
}
