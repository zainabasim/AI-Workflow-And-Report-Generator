"use client";

import { cn } from "@/lib/utils";

type StepStatus = "locked" | "ready" | "running" | "done" | "error";

const pillStyles: Record<StepStatus, string> = {
  locked:
    "border-[color:var(--stroke)] bg-[color:var(--panel)] text-[color:color-mix(in_srgb,var(--muted)_85%,transparent)] shadow-[inset_0_1px_0_color-mix(in_srgb,var(--foreground)_8%,transparent)]",
  ready:
    "border-[color:var(--stroke)] bg-[color:var(--panel-strong)] text-[color:var(--foreground)] shadow-[0_18px_46px_-40px_rgba(0,0,0,0.25),inset_0_1px_0_color-mix(in_srgb,var(--foreground)_10%,transparent)]",
  running:
    "border-[color:color-mix(in_srgb,var(--accent)_55%,transparent)] bg-[color:color-mix(in_srgb,var(--accent)_16%,rgba(255,255,255,0.06))] text-[color:var(--foreground)] shadow-[0_22px_56px_-42px_color-mix(in_srgb,var(--accent)_55%,transparent),inset_0_1px_0_rgba(255,255,255,0.1)]",
  done:
    "border-[color:color-mix(in_srgb,var(--accent-2)_60%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_16%,rgba(255,255,255,0.06))] text-[color:var(--foreground)] shadow-[0_22px_56px_-42px_color-mix(in_srgb,var(--accent-2)_55%,transparent),inset_0_1px_0_rgba(255,255,255,0.1)]",
  error:
    "border-[color:color-mix(in_srgb,crimson_60%,transparent)] bg-[color:color-mix(in_srgb,crimson_16%,rgba(255,255,255,0.06))] text-[color:var(--foreground)] shadow-[0_22px_56px_-42px_color-mix(in_srgb,crimson_55%,transparent),inset_0_1px_0_rgba(255,255,255,0.1)]",
};

export function Stepper({
  className,
  steps,
}: {
  className?: string;
  steps: Array<{ label: string; status: StepStatus }>;
}) {
  const segments = Math.max(1, steps.length - 1);
  const doneCount = steps.filter((s) => s.status === "done").length;
  const runningIndex = steps.findIndex((s) => s.status === "running");
  const inProgress = runningIndex >= 0 ? 0.55 : 0;
  const progress = Math.min(1, Math.max(0, (doneCount + inProgress) / segments));

  return (
    <div className={cn("w-full", className)}>
      <div className="relative">
        <div className="h-3 w-full rounded-full border border-[color:var(--stroke)] bg-[color:var(--panel)] shadow-[inset_0_1px_0_color-mix(in_srgb,var(--foreground)_8%,transparent)]" />
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-[linear-gradient(90deg,color-mix(in_srgb,var(--accent-2)_90%,white),color-mix(in_srgb,var(--accent)_90%,white))] shadow-[0_0_24px_color-mix(in_srgb,var(--accent-2)_55%,transparent)]"
          style={{ width: `${progress * 100}%` }}
        />

        <div className="absolute inset-0 flex items-center justify-between px-1.5">
          {steps.map((s, idx) => (
            <div
              key={s.label}
              className={cn(
                "flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold tracking-tight backdrop-blur",
                pillStyles[s.status],
              )}
            >
              <div
                className={cn(
                  "flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-extrabold",
                  s.status === "done"
                    ? "bg-[color:color-mix(in_srgb,var(--accent-2)_70%,white)] text-black"
                    : s.status === "running"
                      ? "bg-[color:color-mix(in_srgb,var(--accent)_70%,white)] text-black"
                      : s.status === "error"
                        ? "bg-[color:color-mix(in_srgb,crimson_70%,white)] text-black"
                        : "bg-[color:rgba(255,255,255,0.06)] text-[color:var(--foreground)]",
                )}
              >
                {idx + 1}
              </div>
              <span className="hidden sm:inline">{s.label}</span>
              <span className="sm:hidden">{s.label.split(/\s+/g)[0]}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
