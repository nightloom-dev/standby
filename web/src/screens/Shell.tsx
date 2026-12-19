// The app shell: header with the routes and the network, the screen of the current route, footer.
// It reads /api/health once and hands it to the screens that need it.
import type { Health } from "@standby/api";
import { Compass } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { usePorts } from "../ports.ts";
import { Link, type Route, useRouter } from "../router/index.tsx";
import { buttonClass, EmptyState } from "../ui/index.ts";
import { DEMO_LINE_ID, Feed } from "./Feed.tsx";
import { LineView } from "./LineView.tsx";
import { Join } from "./Join.tsx";
import { type Loaded, useLoad } from "./load.tsx";
import { Mom } from "./Mom.tsx";
import { NewLine } from "./NewLine.tsx";
import "./screens.css";
import "./flows.css";

/** The mark: a flat trace with one burst. */
function Logo() {
  return (
    <svg className="brand__mark" viewBox="0 0 28 24" width="28" height="24" aria-hidden="true">
      <path d="M1 12h7l2.2-7 3.6 14 2.6-10 1.6 3H27" />
    </svg>
  );
}

function Network({ health }: { health: Loaded<Health> }) {
  if (health.state === "error") {
    return (
      <span className="network">
        <span className="network__dot network__dot--down" aria-hidden="true" />
        Testnet RPC out of reach
      </span>
    );
  }
  return (
    <span className="network">
      <span
        className={health.state === "ready" ? "network__dot network__dot--ok" : "network__dot"}
        aria-hidden="true"
      />
      Testnet
      {health.state === "ready" ? <span> · ledger {health.data.latestLedger.toLocaleString("en")}</span> : null}
    </span>
  );
}

function titleOf(route: Route): string {
  switch (route.name) {
    case "feed":
      return "Live feed";
    case "line":
      return `Line #${route.lineId}`;
    case "mom":
      return "Mom";
    case "join":
      return `Join line #${route.lineId}`;
    case "newLine":
      return "New line";
    case "notFound":
      return "Not found";
  }
}

export function Shell() {
  const ports = usePorts();
  const { route, href } = useRouter();
  const [health, reloadHealth] = useLoad(() => ports.health(), "health");

  // A new screen: name it in the tab and move focus to it, as a page load would.
  const title = titleOf(route);
  const shown = useRef(title);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    document.title = `${title} · Standby`;
    if (shown.current === title) return;
    shown.current = title;
    main.current?.focus();
  }, [title]);

  const nav: { label: string; to: string; current: boolean }[] = [
    { label: "Feed", to: href({ name: "feed" }), current: route.name === "feed" },
    {
      label: "Family line",
      to: href({ name: "line", lineId: DEMO_LINE_ID }),
      current: route.name === "line" || route.name === "join" || route.name === "newLine",
    },
    { label: "Mom", to: href({ name: "mom" }), current: route.name === "mom" },
  ];

  let screen: ReactNode;
  switch (route.name) {
    case "feed":
      screen = <Feed health={health} />;
      break;
    case "line":
      screen = <LineView key={route.lineId} lineId={route.lineId} health={health} onRetryHealth={reloadHealth} />;
      break;
    case "mom":
      screen = <Mom />;
      break;
    case "join":
      screen = <Join key={route.lineId} lineId={route.lineId} health={health} />;
      break;
    case "newLine":
      screen = <NewLine />;
      break;
    case "notFound":
      screen = (
        <EmptyState
          icon={<Compass size={20} />}
          title="There is no such page"
          action={
            <Link className={buttonClass("primary")} href={href({ name: "feed" })}>
              Go to the live feed
            </Link>
          }
        >
          The address does not match a screen of Standby. Lines live at /line/ followed by their number.
        </EmptyState>
      );
  }

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <div className="top__inner">
          <Link className="brand" href={href({ name: "feed" })} aria-label="Standby, the live feed">
            <Logo />
            Standby
          </Link>
          <nav className="nav" aria-label="Main">
            {nav.map((item) => (
              <Link key={item.label} href={item.to} aria-current={item.current ? "page" : undefined}>
                {item.label}
              </Link>
            ))}
          </nav>
          <Network health={health} />
        </div>
      </header>
      <main id="main" ref={main} tabIndex={-1}>
        {screen}
      </main>
      <footer className="foot">
        <p>Standby runs on Stellar testnet only. No real money moves here.</p>
        <p>Quake data: USGS and EMSC. Map: OpenFreeMap, © OpenMapTiles, data from OpenStreetMap.</p>
      </footer>
    </>
  );
}
