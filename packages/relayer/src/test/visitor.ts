import { Effect, Schema } from "effect";

import { SponsorshipAnswer } from "../answer.ts";

const Answer = Schema.fromJsonString(SponsorshipAnswer);

export type PostRoute =
  | "quote"
  | "trade"
  | "withdrawal"
  | "registration"
  | "sign-in";

export const readAnswer = (response: Response) =>
  Effect.promise(() => response.text()).pipe(
    Effect.flatMap(Schema.decodeEffect(Answer)),
  );

export function visitor(origin: string, ip: string) {
  let cookie = "";
  let csrfToken = "";

  return {
    arrival: () =>
      new Request(`${origin}/api/sponsorship/browser`, {
        headers: { "CF-Connecting-IP": ip },
      }),

    request: (
      route: PostRoute,
      body: BodyInit,
      headers: Record<string, string> = {},
    ) => {
      const init = {
        method: "POST",
        body,
        duplex: "half",
        headers: {
          "CF-Connecting-IP": ip,
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
          Cookie: cookie,
          Origin: origin,
          ...headers,
        },
      };

      return new Request(`${origin}/api/sponsorship/${route}`, init);
    },

    receive: Effect.fn("receive")(function* (response: Response) {
      cookie = response.headers.get("Set-Cookie")?.split(";")[0] ?? cookie;
      const answer = yield* readAnswer(response);

      if (SponsorshipAnswer.guards.Browser(answer)) {
        csrfToken = answer.csrfToken;
      }

      return answer;
    }),
  };
}
