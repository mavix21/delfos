import { m } from "../paraglide/messages.js";
import chart from "../assets/chart.svg";
import sparkline from "../assets/sparkline.svg";

export function PriceChart() {
  return (
    <figure className="relative mobile:mt-6">
      <picture>
        <source
          media="(width < 47.5rem)"
          srcSet={sparkline}
          width="320"
          height="53"
        />
        <img
          className="w-full max-mobile:h-14"
          src={chart}
          alt={m.price_chart()}
          width="418"
          height="142"
        />
      </picture>
      <span className="absolute right-0 bottom-3/5 hidden font-mono text-mono-small text-print-silver mobile:block">
        $96,400
      </span>
      <figcaption className="hidden justify-between pt-2 font-mono text-mono-small text-print-silver mobile:flex">
        {["10:00", "10:01", "10:02", "10:03", "10:04", "10:05"].map((time) => (
          <span key={time}>{time}</span>
        ))}
      </figcaption>
    </figure>
  );
}
