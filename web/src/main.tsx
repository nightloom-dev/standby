// Placeholder screen: proves the web → /api → testnet RPC path. The real screens replace it.
import { healthResponseSchema, type HealthResponse } from "@standby/api";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then(async (response) => {
        if (!response.ok) throw new Error(`/api/health answered ${response.status}`);
        setHealth(healthResponseSchema.parse(await response.json()));
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
  }, []);

  return (
    <main>
      <h1>Standby</h1>
      {error && <p role="alert">{error}</p>}
      {!error && !health && <p role="status">Reading the network…</p>}
      {health && (
        <dl>
          <dt>Network</dt>
          <dd>{health.network}</dd>
          <dt>Latest ledger</dt>
          <dd>{health.latestLedger}</dd>
        </dl>
      )}
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");
createRoot(root).render(<App />);
