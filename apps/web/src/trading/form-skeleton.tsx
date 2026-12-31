import { SkeletonBlock } from "@delfos/ui/components/loading";

import { PRESETS } from "./pick-form";

export function FormSkeleton() {
  return (
    <div className="grid content-start">
      <div className="grid h-12 grid-cols-2 place-items-center border-b border-hairline">
        <SkeletonBlock className="h-4 w-14 rounded-sm" />
        <SkeletonBlock className="h-4 w-14 rounded-sm" />
      </div>
      <div className="mt-6 grid grid-cols-2 gap-2">
        <SkeletonBlock className="h-12 rounded-md" />
        <SkeletonBlock className="h-12 rounded-md" />
      </div>
      <div className="mt-6 flex h-15.5 items-end justify-between gap-2 compact:h-17.5">
        <div className="grid h-full content-between py-1">
          <SkeletonBlock className="h-3 w-14 rounded-sm" />
          <SkeletonBlock className="h-9 w-16 rounded-sm" />
        </div>
        <div className="flex gap-2">
          {PRESETS.map((preset) => (
            <SkeletonBlock
              key={preset}
              className="h-11 w-12 rounded-full mobile:w-16"
            />
          ))}
        </div>
      </div>
      <div className="mt-4 grid min-h-42 max-compact:min-h-46 content-start gap-3 border-t border-hairline pt-4">
        <div className="flex h-9 items-center justify-between">
          <SkeletonBlock className="h-3 w-32 rounded-sm" />
          <SkeletonBlock className="h-6 w-16 rounded-sm" />
        </div>
        <div className="flex h-4.5 items-center justify-between">
          <SkeletonBlock className="h-3 w-32 rounded-sm" />
          <SkeletonBlock className="h-3 w-10 rounded-sm" />
        </div>
        <div className="flex h-4.5 items-center justify-between">
          <SkeletonBlock className="h-3 w-20 rounded-sm" />
          <SkeletonBlock className="h-3 w-10 rounded-sm" />
        </div>
        <SkeletonBlock className="mt-1 h-3 w-56 rounded-sm" />
      </div>
    </div>
  );
}
