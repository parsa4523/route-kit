import { handleProxyRequest } from "./proxy";

export default {
  fetch: (request: Request): Promise<Response> => handleProxyRequest(request),
};
