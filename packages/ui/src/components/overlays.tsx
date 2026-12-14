import {
  Dialog as Root,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import {
  Popover as Popup,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import {
  Tooltip as Hint,
  TooltipTrigger,
  TooltipContent,
} from "@ui-sdk/react/tooltip";
import { X } from "lucide-react";
import type { ComponentProps, ReactNode, ReactElement } from "react";
import { interactive } from "./button";

const popup =
  "transition-reveal duration-move ease-out-expo data-ending-style:duration-press entering:opacity-0 origin-trigger motion-safe:entering:scale-95 motion-reduce:transition-none";

export const floating = `${popup} rounded-md bg-surface text-primary shadow-floating ring-1 ring-hairline`;

const modalMotion =
  "duration-dialog ease-out-quint data-ending-style:duration-move motion-reduce:transition-none";

const sheetMotion =
  "max-mobile:duration-sheet max-mobile:ease-vaul mobile:duration-dialog mobile:ease-out-quint mobile:data-ending-style:duration-move motion-reduce:transition-none";

const presentation = {
  dialog:
    "w-screen-inset max-w-dialog entering:opacity-0 motion-safe:entering:scale-95",
  sheet:
    "max-mobile:mt-auto max-mobile:mb-0 max-mobile:w-full max-mobile:rounded-b-none max-mobile:pb-sheet max-mobile:motion-safe:entering:translate-y-full mobile:w-dialog mobile:entering:opacity-0 mobile:motion-safe:entering:scale-95",
};

type DialogProps = Pick<
  ComponentProps<typeof Root>,
  "open" | "onOpenChange" | "onOpenChangeComplete"
> & {
  title: string;
  closeLabel: string;
  trigger?: ReactElement;
  children: ReactNode;
};

function Modal({
  title,
  closeLabel,
  trigger,
  children,
  sheet = false,
  ...props
}: DialogProps & { sheet?: boolean }) {
  const timing = sheet ? sheetMotion : modalMotion;

  return (
    <Root {...props} modal>
      {trigger && <DialogTrigger render={trigger} />}
      <DialogBackdrop
        className={`fixed inset-0 bg-print-ink/55 transition-opacity entering:opacity-0 ${timing}`}
      />
      <DialogContent
        className={`fixed inset-0 m-auto h-fit max-h-viewport-inset overflow-y-auto overscroll-contain rounded-xl bg-surface p-4 mobile:p-6 text-primary shadow-modal outline-none transition-reveal ${timing} ${sheet ? presentation.sheet : presentation.dialog}`}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <DialogTitle className="text-subtitle text-balance">
            {title}
          </DialogTitle>
          <DialogClose
            aria-label={closeLabel}
            className={`${interactive} grid size-11 shrink-0 place-items-center rounded-full hover:bg-elevated`}
          >
            <X size={20} />
          </DialogClose>
        </div>
        {children}
      </DialogContent>
    </Root>
  );
}

export function Dialog(props: DialogProps) {
  return <Modal {...props} />;
}

export function Sheet(props: DialogProps) {
  return <Modal {...props} sheet />;
}

export function Popover({
  title,
  trigger,
  children,
}: {
  title: string;
  trigger: ReactElement;
  children: ReactNode;
}) {
  return (
    <Popup modal>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        sideOffset={8}
        align="end"
        className={`${floating} anchor-bounds w-80 max-w-screen-inset overflow-auto p-4`}
      >
        <PopoverTitle className="mb-3 text-subtitle">{title}</PopoverTitle>
        {children}
      </PopoverContent>
    </Popup>
  );
}

export function Tooltip({
  label,
  children,
}: {
  label: string;
  children: ReactElement;
}) {
  return (
    <Hint>
      <TooltipTrigger render={children} />
      <TooltipContent
        sideOffset={8}
        className={`${popup} rounded-sm bg-contrast px-3 py-2 text-small text-on-contrast`}
      >
        {label}
      </TooltipContent>
    </Hint>
  );
}
