import { createServerApp } from "./app";
import { ENV } from "./env.server";

const getLocalCorsOrigin = (): string => {
  try {
    return ENV.CORS_ORIGIN || "*";
  } catch {
    return "*";
  }
};

const app = createServerApp({
  fallbackCorsOrigin: getLocalCorsOrigin(),
});

export type { AppType } from "./app";

export default {
  fetch: app.fetch,
  port: Number(process.env.PORT ?? 3000),
  idleTimeout: 30,
};
