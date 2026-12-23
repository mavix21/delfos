import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./.tanstack/routeTree.gen";

const scriptNonce = createIsomorphicFn().server(() =>
  getRequestHeader("x-script-nonce"),
);

export function getRouter() {
  const nonce = scriptNonce();

  return createRouter({
    routeTree,
    scrollRestoration: true,
    ssr: nonce ? { nonce } : {},
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
