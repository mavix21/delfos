import { createFileRoute } from "@tanstack/react-router";

import { Markets } from "../preview/markets";

export const Route = createFileRoute("/preview/")({ component: Markets });
