"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { cn } from "@/lib/utils";

export function Markdown({
  className,
  children,
}: {
  className?: string;
  children: string;
}) {
  return (
    <div className={cn("text-sm leading-6 text-[color:var(--foreground)]", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h2: (p) => <h2 className="mt-6 text-lg font-semibold tracking-tight" {...p} />,
          h3: (p) => <h3 className="mt-5 text-base font-semibold tracking-tight" {...p} />,
          p: (p) => <p className="mt-3 text-[color:var(--muted)]" {...p} />,
          strong: (p) => <strong className="font-semibold text-[color:var(--foreground)]" {...p} />,
          ul: (p) => <ul className="mt-3 list-disc pl-5 text-[color:var(--muted)]" {...p} />,
          ol: (p) => <ol className="mt-3 list-decimal pl-5 text-[color:var(--muted)]" {...p} />,
          li: (p) => <li className="mt-1" {...p} />,
          a: (p) => (
            <a
              className="text-[color:color-mix(in_srgb,var(--accent)_70%,white)] underline underline-offset-4"
              target="_blank"
              rel="noreferrer"
              {...p}
            />
          ),
          hr: () => <div className="my-6 h-px w-full bg-[color:var(--stroke)]" />,
          code: ({ className: c, ...p }) => (
            <code
              className={cn(
                "rounded-md bg-[color:var(--panel-strong)] px-1 py-0.5 font-mono text-[13px] text-[color:var(--foreground)]",
                c,
              )}
              {...p}
            />
          ),
          pre: (p) => (
            <pre
              className="mt-4 overflow-auto rounded-xl border border-[color:var(--stroke)] bg-[color:var(--panel-strong)] p-3 text-[13px] leading-5 text-[color:var(--foreground)]"
              {...p}
            />
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
