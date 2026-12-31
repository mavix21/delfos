import { SectionTitle } from "./layout";
import { Card } from "./surface";

const colors = [
  ["bg-canvas", "bg-canvas"],
  ["bg-surface", "bg-surface"],
  ["bg-elevated", "bg-elevated"],
  ["border-hairline", "bg-hairline"],
  ["text-primary", "bg-primary"],
  ["text-secondary", "bg-secondary"],
  ["action-contrast", "bg-contrast"],
  ["action-on-contrast", "bg-on-contrast"],
  ["bg-hero", "bg-hero-surface"],
  ["market-up", "bg-market-up"],
  ["market-down", "bg-market-down"],
  ["market-up-soft", "bg-market-up-soft"],
  ["market-down-soft", "bg-market-down-soft"],
  ["bg-receipt", "bg-receipt"],
  ["text-on-hero", "bg-on-hero"],
  ["text-on-color", "bg-on-color"],
  ["gain-fill", "bg-gain-fill"],
  ["gain-text", "bg-gain-text"],
  ["print-cream", "bg-print-cream"],
  ["print-ink", "bg-print-ink"],
  ["print-orange", "bg-print-orange"],
  ["print-lavender", "bg-print-lavender"],
  ["print-paper", "bg-print-paper"],
  ["print-mist", "bg-print-mist"],
  ["print-line", "bg-print-line"],
  ["print-graphite", "bg-print-graphite"],
  ["print-night", "bg-print-night"],
  ["print-slate", "bg-print-slate"],
  ["print-steel", "bg-print-steel"],
  ["print-silver", "bg-print-silver"],
  ["print-peach", "bg-print-peach"],
  ["print-iris", "bg-print-iris"],
  ["print-clay", "bg-print-clay"],
  ["print-indigo", "bg-print-indigo"],
];

const typography = [
  ["Hero", "font-display text-hero", "Philosopher · 64/68"],
  ["Display", "font-display text-display", "Philosopher · 48/52"],
  ["Title", "font-display text-title", "Philosopher · 32/40"],
  ["Body", "font-body text-body", "Geist · 16/20"],
  ["Caption", "font-body text-caption", "Geist · 14/18"],
  ["Mono", "font-mono text-mono", "Geist Mono · 14/18"],
  ["Mono Large", "font-mono text-mono-large", "Geist Mono · 16/20"],
  ["Subtitle", "font-body text-subtitle", "Geist · 20/24"],
  ["Mono Small", "font-mono text-mono-small", "Geist Mono · 12/16"],
  ["Amount", "font-body text-amount", "Geist · 44/48"],
  ["Headline", "font-body text-headline", "Geist · 28/32"],
  ["Button", "font-body text-button", "Geist · 16/20"],
  ["Small", "font-body text-small", "Geist · 12/16"],
];

const spacing = [
  ["4", "w-1"],
  ["8", "w-2"],
  ["12", "w-3"],
  ["16", "w-4"],
  ["24", "w-6"],
  ["32", "w-8"],
  ["48", "w-12"],
  ["96", "w-24"],
];

const radii = [
  ["8", "w-20 rounded-sm"],
  ["14", "w-20 rounded-md"],
  ["20", "w-20 rounded-lg"],
  ["28", "w-20 rounded-xl"],
  ["9999", "w-20 rounded-full"],
];

function Scale({ items }: { items: string[][] }) {
  return (
    <div className="flex flex-wrap gap-6 font-mono text-mono">
      {items.map(([label, style]) => (
        <div key={label}>
          <div className={`mb-2 h-14 bg-market-down ${style}`} />
          {label}px
        </div>
      ))}
    </div>
  );
}

export function Foundations({
  colorsTitle,
  typeTitle,
  spacingTitle,
  radiiTitle,
}: {
  colorsTitle: string;
  typeTitle: string;
  spacingTitle: string;
  radiiTitle: string;
}) {
  return (
    <>
      <SectionTitle>{colorsTitle}</SectionTitle>
      <div className="grid grid-cols-2 mobile:grid-cols-4 wide:grid-cols-8 gap-4">
        {colors.map(([name, style]) => (
          <div className="font-mono text-mono-small" key={name}>
            <div
              className={`mb-2 h-20 rounded-md border border-hairline ${style}`}
            />
            {name}
          </div>
        ))}
      </div>
      <SectionTitle>{typeTitle}</SectionTitle>
      <Card>
        {typography.map(([name, style, metrics]) => (
          <div
            key={name}
            className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline py-3 last:border-b-0"
          >
            <span className={style}>{name}</span>
            <span className="font-mono text-mono-small text-secondary">
              {metrics}
            </span>
          </div>
        ))}
      </Card>
      <SectionTitle>{spacingTitle}</SectionTitle>
      <Scale items={spacing} />
      <SectionTitle>{radiiTitle}</SectionTitle>
      <Scale items={radii} />
    </>
  );
}
