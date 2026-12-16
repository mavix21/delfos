import handler from "@tanstack/react-start/server-entry";
import { paraglideMiddleware } from "./paraglide/server.js";

export default {
  fetch(request: Request) {
    if (new URL(request.url).pathname === "/api/trader") {
      return new Response(null, {
        status: 204,
        headers: { "Cache-Control": "no-store" },
      });
    }

    return paraglideMiddleware(request, () => handler.fetch(request));
  },
};
