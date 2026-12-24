import {
  NumberInput,
  NumberInputControl,
  NumberInputGroup,
} from "@ui-sdk/react/number-input";

import {
  Checkbox as CheckRoot,
  CheckboxIndicator,
} from "@ui-sdk/react/checkbox";
import { Field as FieldRoot, FieldLabel } from "@ui-sdk/react/field";
import { Input as TextInput } from "@ui-sdk/react/input";
import {
  Select as SelectRoot,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectValue,
} from "@ui-sdk/react/select";
import { Switch as SwitchRoot, SwitchThumb } from "@ui-sdk/react/switch";
import { Check, ChevronDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { interactive, focus } from "./button";
import { floating } from "./overlays";

const control =
  "h-12 w-full rounded-md border border-secondary bg-surface px-4 text-body text-primary transition-colors duration-quick ease-out-expo hover:border-primary disabled:opacity-50 motion-reduce:transition-none";

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <FieldRoot className="grid gap-2">
      <FieldLabel className="text-caption text-secondary">{label}</FieldLabel>
      {children}
    </FieldRoot>
  );
}

export function Input(props: ComponentProps<typeof TextInput>) {
  return <TextInput {...props} className={`${control} ${focus}`} />;
}

export function DecimalField({
  label,
  large,
  placeholder,
  ...props
}: ComponentProps<typeof NumberInput> & {
  label: string;
  large?: boolean;
  placeholder: string;
}) {
  return (
    <FieldRoot className="min-w-0 flex-1">
      <FieldLabel className="sr-only">{label}</FieldLabel>
      <NumberInput {...props}>
        <NumberInputGroup>
          <NumberInputControl
            className={`${focus} w-full min-w-0 rounded-sm tabular-nums placeholder:text-secondary ${large ? "text-center text-display font-semibold" : "text-headline compact:text-amount"}`}
            placeholder={placeholder}
            inputMode="decimal"
          />
        </NumberInputGroup>
      </NumberInput>
    </FieldRoot>
  );
}

export function Select({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <SelectRoot
        value={value}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        <SelectLabel className="text-caption text-secondary">
          {label}
        </SelectLabel>
        <SelectTrigger
          className={`${control} ${interactive} mt-2 flex items-center justify-between`}
        >
          <SelectValue />
          <ChevronDown size={20} />
        </SelectTrigger>
        <SelectContent
          className={`${floating} anchor-bounds overflow-y-auto p-1`}
          sideOffset={8}
        >
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              className="flex cursor-pointer items-center justify-between rounded-sm px-3 min-h-11 py-2 data-highlighted:bg-elevated data-selected:font-semibold"
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </SelectRoot>
    </div>
  );
}

export function Switch({
  label,
  ...props
}: ComponentProps<typeof SwitchRoot> & { label: string }) {
  return (
    <label className="flex min-h-11 items-center justify-between gap-3 text-button">
      {label}
      <SwitchRoot
        {...props}
        className={`${interactive} relative before:absolute before:inset-x-0 before:-inset-y-2 flex h-7 w-12 shrink-0 items-center rounded-full bg-secondary p-1 hover:brightness-110 data-checked:bg-contrast`}
      >
        <SwitchThumb className="size-5 rounded-full bg-canvas transition-transform duration-move ease-in-out-cubic data-checked:translate-x-5 motion-reduce:transition-none" />
      </SwitchRoot>
    </label>
  );
}

export function Checkbox({
  label,
  ...props
}: ComponentProps<typeof CheckRoot> & { label: string }) {
  return (
    <label className="flex min-h-11 items-center gap-3 text-button">
      <CheckRoot
        {...props}
        className={`${interactive} relative before:absolute before:top-1/2 before:left-1/2 before:size-11 before:-translate-1/2 grid size-6 shrink-0 place-items-center rounded-sm border border-secondary hover:border-primary focus-visible:outline-contrast data-checked:border-contrast data-checked:bg-contrast data-checked:text-on-contrast`}
      >
        <CheckboxIndicator
          keepMounted
          className="transition-opacity duration-quick ease-out-expo data-unchecked:opacity-0 motion-reduce:transition-none"
        >
          <Check size={16} />
        </CheckboxIndicator>
      </CheckRoot>
      {label}
    </label>
  );
}

export function CurrencyField({
  prefix = "$",
  description,
  label,
  value,
  onChange,
  invalid,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  invalid: boolean;
  children?: ReactNode;
  prefix?: string;
  description?: string | undefined;
}) {
  return (
    <div className="flex items-end justify-between gap-2">
      <FieldRoot className="grid min-w-0 flex-1 gap-1">
        <FieldLabel className="text-caption text-secondary">{label}</FieldLabel>
        <div className="flex items-center rounded-md text-title font-semibold tabular-nums focus-within:outline-2 compact:text-amount">
          <span aria-hidden="true">{prefix}</span>
          <TextInput
            className="w-full min-w-0 outline-none"
            inputMode="decimal"
            value={value}
            placeholder="0"
            aria-invalid={invalid}
            aria-description={description}
            onChange={(event) => onChange(event.currentTarget.value)}
          />
        </div>
      </FieldRoot>
      {children}
    </div>
  );
}
