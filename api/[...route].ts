// The Vercel function: every /api/* request goes to the server's handle().
import { handle } from "../server/src/index.ts";

export default { fetch: handle };
