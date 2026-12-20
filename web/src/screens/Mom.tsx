// `/mom`: mom's phone, mobile first. A passkey wallet, her home on this phone, then her line:
// on standby, a confirmed quake near home, or open to pay a merchant QR. The map under her phone
// is the only one that ever draws her home.
import { ArrowRight, Fingerprint, LockOpen, Moon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { formatUnits, formatUsdc } from "../amounts/index.ts";
import { MapLegend, QuakeMap } from "../map/index.tsx";
import { usePorts, type Wallet } from "../ports.ts";
import { Link, useRouter } from "../router/index.tsx";
import { Busy, buttonClass, formatMoment, Skeleton, Stat, SummaryBar, useNow } from "../ui/index.ts";
import { LoadError, useLoad } from "./load.tsx";
import { spendable } from "./line-data.ts";
import { hex, loadMom, type MomData } from "./mom-data.ts";
import { inFiat, OpenCard, StandbyCard, UnlockCard } from "./MomLine.tsx";
import { MomPay } from "./MomPay.tsx";
import { markersOf } from "./FeedList.tsx";
import { HomeStep, LinkHome, NoLine } from "./MomSetup.tsx";
import type { Payment } from "./payment.ts";
import { PayTrail } from "./PayTrail.tsx";
import { SignedInAs, useSession, WalletStep } from "./session.tsx";
import "./mom.css";

function Frame({ title, lede, children }: { title: ReactNode; lede: string; children: ReactNode }) {
  return (
    <div className="screen mom">
      <header className="screen__title">
        <h1 className="display">{title}</h1>
        <p className="lede">{lede}</p>
      </header>
      {children}
    </div>
  );
}

const LEDE = "A wallet with no seed phrase, a home that never leaves this phone, and a pharmacy QR paid from the family's line.";

const WELCOME = (
  <>
    Help from family, <em>one tap away.</em>
  </>
);

function Waiting() {
  return (
    <Busy label="Loading" className="duo">
      <Skeleton height="16rem" />
      <Skeleton height="16rem" />
    </Busy>
  );
}

/**
 * The line, set up: her map fills the screen, with mom's phone over it on the left (the state
 * card or the pay flow), the line at a glance top right and, while she pays, the payment's
 * trail bottom right. Stacked on a phone: map, glance over it, phone, trail.
 */
function Ready({ mom, wallet, reload }: { mom: MomData & { line: NonNullable<MomData["line"]> }; wallet: Wallet; reload: () => void }) {
  const now = useNow();
  const { href } = useRouter();
  const [paying, setPaying] = useState(false);
  const [editingHome, setEditingHome] = useState(false);
  const [trail, setTrail] = useState<Payment | null>(null);
  const markers = useMemo(() => markersOf(mom.feed), [mom.feed]);
  const data = mom.line;
  const { line } = data;
  if (editingHome) {
    return (
      <Frame title={WELCOME} lede={LEDE}>
        <HomeStep
          feed={mom.feed}
          radiusKm={line.rule.radiusKm}
          initial={mom.home}
          onSaved={() => {
            setEditingHome(false);
            reload();
          }}
          onCancel={() => setEditingHome(false)}
        />
      </Frame>
    );
  }
  const open = line.openUntil * 1000 > now;
  const can = spendable(data);
  const rule = `M${formatUnits(line.rule.minMagX10, 1, { min: 1, max: 1 })}+ within ${line.rule.radiusKm} km`;

  const title = paying ? (
    <>
      Pay at the counter, <em>in {mom.rate.fiatCurrency}.</em>
    </>
  ) : open ? (
    <>
      Your line is <em>open.</em>
    </>
  ) : mom.candidate ? (
    <>
      A quake near home, <em>confirmed.</em>
    </>
  ) : (
    <>
      Your line is <em>on standby.</em>
    </>
  );

  return (
    <div className={paying ? "screen--bleed mom-stage mom-stage--paying" : "screen--bleed mom-stage"}>
      <div className="mom-stage__map">
        <QuakeMap
          quakes={markers}
          selectedId={mom.candidate?.feed.quakeId ?? null}
          onSelect={() => undefined}
          zone={mom.home ? { lat: mom.home.latE6 / 1e6, lon: mom.home.lonE6 / 1e6, radiusKm: line.rule.radiusKm } : null}
          legend={false}
        />
      </div>
      <div className="map__float mom-stage__legend">
        <MapLegend zoneKm={mom.home ? line.rule.radiusKm : undefined} />
      </div>
      <SummaryBar label="Your line at a glance">
        <Stat
          label={`Line #${line.lineId}`}
          value={
            <span className={open ? "mom-state mom-state--open" : "mom-state"}>
              {open ? <LockOpen size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
              {open ? "Open" : "Standby"}
            </span>
          }
        />
        {open ? <Stat label="Until" value={formatMoment(line.openUntil * 1000)} /> : <Stat label="Opens on" value={rule} />}
        <Stat label={open ? "Can pay now" : "Ready when it opens"} value={inFiat(can, mom.rate)} note={`${formatUsdc(can)} USDC from ${data.payers.length} payers`} />
      </SummaryBar>
      <section className="card mom-phone" aria-label="Mom's phone">
        <header className="mom-phone__bar">
          <span className="muted">
            Line #{line.lineId} · from {data.payers.length} family members abroad
          </span>
          <span className="chip chip--ok">
            <Fingerprint size={12} aria-hidden="true" />
            Mom
          </span>
        </header>
        <div className="mom-phone__body">
          <h1 className="mom-phone__title">{title}</h1>
          {paying ? (
            <MomPay
              data={data}
              rate={mom.rate}
              onTrail={setTrail}
              onMoved={reload}
              onDone={() => {
                setPaying(false);
                setTrail(null);
              }}
            />
          ) : open ? (
            <OpenCard data={data} can={can} rate={mom.rate} now={now} onPay={() => setPaying(true)} />
          ) : mom.candidate && mom.home ? (
            <UnlockCard data={data} home={mom.home} candidate={mom.candidate} onOpened={reload} />
          ) : (
            <StandbyCard data={data} onChangeHome={() => setEditingHome(true)} />
          )}
        </div>
        <footer className="mom-phone__foot">
          <SignedInAs wallet={wallet} names={data.names} />
          <Link className={buttonClass("ghost", true)} href={href({ name: "line", lineId: line.lineId })}>
            See the family line #{line.lineId}
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </footer>
      </section>
      {paying && trail !== null ? <PayTrail payment={trail} /> : null}
    </div>
  );
}

function MomHome({ wallet }: { wallet: Wallet }) {
  const ports = usePorts();
  const [loaded, reload] = useLoad(() => loadMom(ports, wallet.address), `mom-${wallet.address}`);
  if (loaded.state === "loading") {
    return (
      <Frame title={WELCOME} lede={LEDE}>
        <Waiting />
      </Frame>
    );
  }
  if (loaded.state === "error") {
    return (
      <Frame title={WELCOME} lede={LEDE}>
        <LoadError error={loaded.error} onRetry={reload} />
      </Frame>
    );
  }
  const mom = loaded.data;
  if (mom.home === null) {
    return (
      <Frame title={WELCOME} lede={LEDE}>
        <HomeStep feed={mom.feed} radiusKm={mom.line?.line.rule.radiusKm ?? null} onSaved={reload} />
      </Frame>
    );
  }
  if (mom.line === null) {
    return (
      <Frame title={WELCOME} lede={LEDE}>
        <NoLine wallet={wallet} onSeeded={reload} />
      </Frame>
    );
  }
  const { line } = mom.line;
  if (line.home !== hex(ports.zone.commitHome(mom.home))) {
    return (
      <Frame title={WELCOME} lede={LEDE}>
        <LinkHome lineId={line.lineId} replaces={line.home !== null} home={mom.home} onLinked={reload} />
      </Frame>
    );
  }
  return <Ready mom={{ ...mom, line: mom.line }} wallet={wallet} reload={reload} />;
}

export function Mom() {
  const { session, signIn, retry } = useSession();
  if (session.state === "ready" && session.data !== null) return <MomHome key={session.data.address} wallet={session.data} />;
  return (
    <Frame title={WELCOME} lede={LEDE}>
      {session.state === "loading" ? (
        <Waiting />
      ) : session.state === "error" ? (
        <LoadError error={session.error} onRetry={retry} />
      ) : (
        <WalletStep passkeyName="Mom" title="Create your wallet" onWallet={signIn}>
          One tap with your fingerprint or face. No seed phrase to keep and no XLM to buy: Standby sponsors the network
          fees.
        </WalletStep>
      )}
    </Frame>
  );
}
