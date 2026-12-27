import { createFileRoute } from "@tanstack/react-router";

import { Live } from "../preview/markets";

export const Route = createFileRoute("/preview/live")({ component: Live });
