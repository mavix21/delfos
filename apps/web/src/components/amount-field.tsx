import { Button } from "@delfos/ui/components/button";
import { DecimalField } from "@delfos/ui/components/fields";

const dollarFormat: Intl.NumberFormatOptions = {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
};

export const dollars = new Intl.NumberFormat("en-US", dollarFormat);

export function AmountField({
  value,
  onChange,
  presets,
  label,
  large = false,
}: {
  value: number | null;
  onChange: (amount: number | null) => void;
  presets: readonly number[];
  label: string;
  large?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-2 ${large ? "flex-col gap-y-6" : ""}`}
    >
      <DecimalField
        label={label}
        large={large}
        placeholder="$0"
        value={value}
        min={0}
        step={0.01}
        locale="en-US"
        format={dollarFormat}
        onValueChange={onChange}
      />
      <div className={`flex gap-2 ${large ? "w-full" : ""}`}>
        {presets.map((amount) => (
          <Button
            key={amount}
            size="small"
            className="min-w-12 flex-1 mobile:min-w-16"
            tone={amount === value ? "contrast" : "outline"}
            aria-pressed={amount === value}
            onClick={() => onChange(amount)}
          >
            {dollars.format(amount)}
          </Button>
        ))}
      </div>
    </div>
  );
}
