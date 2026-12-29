import { m } from "../paraglide/messages.js";
import type { TransferFailure } from "./transfer";

export const problems = {
  cancelled: m.cancelled_error,
  signing: m.sign_error,
  unsent: m.withdraw_unsent,
  unreachable: m.partner_unreachable,
  "signed-out": m.confirm_you,
} satisfies Record<TransferFailure, () => string>;
