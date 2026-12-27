import { createFileRoute } from "@tanstack/react-router";

import { Styles } from "../preview/styles";

export const Route = createFileRoute("/preview/styles")({ component: Styles });
