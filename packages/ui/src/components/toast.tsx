import {
  createToaster,
  Toast,
  ToastClose,
  ToastRegion,
  ToastTitle,
} from "@ui-sdk/react/toast";
import { X } from "lucide-react";
import { useState, useEffect } from "react";
import { interactive } from "./button";

export function useToast() {
  const [notify] = useState(() => createToaster());

  useEffect(
    () => () => {
      notify.dismiss();
    },
    [notify],
  );

  return notify;
}

export function Toaster({
  notify,
  label,
  closeLabel,
}: {
  notify: ReturnType<typeof useToast>;
  label: string;
  closeLabel: string;
}) {
  return (
    <ToastRegion
      toaster={notify}
      aria-label={label}
      maxVisible={1}
      className="fixed right-4 bottom-above-navigation z-30 w-80 max-w-screen-inset nav:right-6 nav:bottom-6"
    >
      {() => (
        <Toast className="flex items-center justify-between gap-4 rounded-md bg-contrast py-3 pr-3 pl-4 text-button text-on-contrast shadow-floating transition-reveal duration-move ease-out-quint data-ending-style:duration-press entering:opacity-0 motion-safe:entering:translate-y-3 motion-reduce:transition-none">
          <ToastTitle />
          <ToastClose
            aria-label={closeLabel}
            className={`${interactive} grid size-11 place-items-center rounded-full hover:bg-on-contrast/15`}
          >
            <X size={20} />
          </ToastClose>
        </Toast>
      )}
    </ToastRegion>
  );
}
