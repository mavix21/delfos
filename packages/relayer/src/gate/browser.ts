import { Effect, Option, Schema } from "effect";
import * as Cookies from "effect/http/Cookies";

import { RequestSeal } from "../request-seal.ts";

const COOKIE = "__Host-delfos";

const CSRF_HEADER = "X-CSRF-Token";

const BROWSER_BYTES = 32;

const BrowserId = Schema.String.check(Schema.isPattern(/^[\w-]{43}$/));

const base64Url = Schema.encodeSync(Schema.Uint8ArrayFromBase64Url);

export interface Browser {
  readonly id: string;
  readonly inStanding: boolean;
}

export const recognizeBrowser = Effect.fn("recognizeBrowser")(function* (
  request: Request,
) {
  const { isSealed } = yield* RequestSeal;
  const cookies = Cookies.parseHeader(request.headers.get("Cookie") ?? "");
  const [id, standing = ""] = (cookies[COOKIE] ?? "").split(".");

  const known = Schema.decodeUnknownOption(BrowserId)(id);

  if (Option.isNone(known)) return Option.none<Browser>();

  return Option.some<Browser>({
    id: known.value,
    inStanding: yield* isSealed("standing", known.value, standing),
  });
});

export const newBrowser = Effect.sync((): Browser => ({
  id: base64Url(crypto.getRandomValues(new Uint8Array(BROWSER_BYTES))),
  inStanding: false,
}));

export const csrfToken = ({ id }: Browser) =>
  Effect.flatMap(RequestSeal, ({ seal }) => seal("csrf", id));

export const hasCsrfToken = ({ id }: Browser, request: Request) =>
  Effect.flatMap(RequestSeal, ({ isSealed }) =>
    isSealed("csrf", id, request.headers.get(CSRF_HEADER) ?? ""),
  );

export const standingCookie = ({ id }: Browser) =>
  Effect.flatMap(RequestSeal, ({ seal }) => seal("standing", id)).pipe(
    Effect.map((standing) => cookie(`${id}.${standing}`)),
  );

export const browserCookie = ({ id }: Browser) => cookie(id);

export function isSameOrigin(request: Request) {
  const site = request.headers.get("Sec-Fetch-Site");

  return (
    request.headers.get("Origin") === new URL(request.url).origin &&
    (site === null || site === "same-origin")
  );
}

function cookie(value: string) {
  return `${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax`;
}
