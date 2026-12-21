import { createServerApp } from "./app";

const app = createServerApp({
  fallbackCorsOrigin: "*",
  enableLogger: false,
});

export type { AppType } from "./app";
export default app;
