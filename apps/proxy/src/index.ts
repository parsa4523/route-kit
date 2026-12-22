import { handleProxyRequest } from "./proxy";

const DEFAULT_PORT = 3000;

// Local dev entry (`bun run dev`). Production runs `src/worker.ts` on Cloudflare.
export default {
  fetch: (request: Request): Promise<Response> => handleProxyRequest(request),
  port: Number(process.env.PORT ?? DEFAULT_PORT),
};
