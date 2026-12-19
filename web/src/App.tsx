// The whole app as one component: the ports it reads through, the base it is mounted under,
// the toasts, and the shell. main.tsx mounts it on real ports; the preview entry on fixtures.
import { type Ports, PortsContext } from "./ports.ts";
import { Router } from "./router/index.tsx";
import { Shell } from "./screens/index.ts";
import { ToastHost } from "./ui/index.ts";

export function App({ ports, base = "" }: { ports: Ports; base?: string }) {
  return (
    <PortsContext value={ports}>
      <Router base={base}>
        <ToastHost>
          <Shell />
        </ToastHost>
      </Router>
    </PortsContext>
  );
}
