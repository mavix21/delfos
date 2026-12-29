import { DurableObject } from "cloudflare:workers";

const KEPT_WITHOUT_CHECKS_MS = 15 * 60 * 1000;

interface KeeperEnv {
  readonly KEEPER: DurableObjectNamespace<Keeper>;
  readonly DATABASE_URL: string;
  readonly HOUSE_SECRET: string;
  readonly PAYER_SECRET: string;
  readonly FOOTBALL_DATA_TOKEN: string;
}

export class Keeper extends DurableObject<KeeperEnv> {
  async keepRunning() {
    const { container } = this.ctx;

    if (container === undefined) throw new Error("Keeper has no container");

    if (!container.running) {
      const { DATABASE_URL, HOUSE_SECRET, PAYER_SECRET, FOOTBALL_DATA_TOKEN } =
        this.env;

      container.start({
        enableInternet: true,
        env: { DATABASE_URL, HOUSE_SECRET, PAYER_SECRET, FOOTBALL_DATA_TOKEN },
      });
    }

    await container.setInactivityTimeout(KEPT_WITHOUT_CHECKS_MS);
  }
}

export default {
  scheduled: (_controller, env) =>
    env.KEEPER.getByName("testnet").keepRunning(),
} satisfies ExportedHandler<KeeperEnv>;
