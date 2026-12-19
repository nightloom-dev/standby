// The preview entry (web/preview.html, served under /preview in dev): the same App as production,
// on fixture ports. It is how the screens are clicked through and tested before the contracts,
// the wallet and the prover exist. The production build does not include it.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../src/App.tsx";
import { SAMPLE_QR } from "./pay.ts";
import { createFixturePorts } from "./ports.ts";
import "./preview.css";

const root = document.getElementById("root");
if (!root) throw new Error("preview.html has no #root element");
createRoot(root).render(
  <StrictMode>
    <div className="preview-note">
      <p>Fixture preview: recorded data. Nothing on this page is live, and a reload starts it over.</p>
      <p>
        A merchant QR to paste on /mom: <code>{SAMPLE_QR}</code>
      </p>
    </div>
    {/* `?hold` keeps every read waiting, for the e2e check of the loading states. */}
    <App ports={createFixturePorts({ hold: new URLSearchParams(window.location.search).has("hold") })} base="/preview" />
  </StrictMode>,
);
