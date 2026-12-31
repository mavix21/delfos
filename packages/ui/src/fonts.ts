import { preload } from "react-dom";
import philosopher from "@fontsource/philosopher/files/philosopher-latin-700-normal.woff2?url";
import geist from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
import mono from "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?url";

export function preloadFonts() {
  for (const href of [philosopher, geist, mono]) {
    preload(href, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  }
}
