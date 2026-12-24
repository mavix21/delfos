import { CreationClaim } from "@delfos/account/credential";
import { QuoteRecord } from "@delfos/account/sponsored-operation";
import { Effect, Option, Schema } from "effect";

import { RequestSeal } from "./request-seal.ts";

const IssuedQuote = Schema.Struct({
  requestId: Schema.String,
  creation: CreationClaim,
  quote: QuoteRecord,
});

export type IssuedQuote = typeof IssuedQuote.Type;

const Payload = Schema.fromJsonString(IssuedQuote);

const Text = Schema.StringFromBase64Url;

export const issueQuote = Effect.fn("issueQuote")(function* (
  issued: IssuedQuote,
) {
  const { seal } = yield* RequestSeal;
  const json = yield* Schema.encodeEffect(Payload)(issued);
  const payload = yield* Schema.encodeEffect(Text)(json);

  return `${payload}.${yield* seal("quote", payload)}`;
}, Effect.orDie);

export const openQuote = Effect.fn("openQuote")(function* (record: string) {
  const { isSealed } = yield* RequestSeal;
  const [payload = "", tag = "", ...rest] = record.split(".");

  if (rest.length > 0 || !(yield* isSealed("quote", payload, tag))) {
    return Option.none<IssuedQuote>();
  }

  return yield* Schema.decodeEffect(Text)(payload).pipe(
    Effect.flatMap(Schema.decodeEffect(Payload)),
    Effect.option,
  );
});
