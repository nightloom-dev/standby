// Local dev runner: serves handle() on 127.0.0.1:8787. Vite proxies /api here.
import { createServer } from "node:http";

const PORT = 8787;

// Locally the only caller is the Vite dev origin. Set before the handler reads its environment.
process.env.ALLOWED_ORIGIN ??= "http://localhost:5173";
const { handle } = await import("./src/index.ts");

createServer(async (req, res) => {
  try {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const hasBody = req.method !== "GET" && req.method !== "HEAD";

    // Throws on a method fetch forbids (TRACE, CONNECT): answered below, the runner stays up.
    const response = await handle(
      new Request(`http://localhost:${PORT}${req.url}`, {
        method: req.method,
        headers,
        body: hasBody ? Buffer.concat(chunks) : undefined,
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (cause) {
    console.error(cause);
    res.writeHead(500).end();
  }
}).listen(PORT, "127.0.0.1", () => console.log(`server: http://localhost:${PORT}`));
