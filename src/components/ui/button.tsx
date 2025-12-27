"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-2xl text-sm font-semibold transition-[transform,background,box-shadow,opacity,border-color] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_70%,white)] focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--background)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45 active:scale-[0.985] active:translate-y-0 hover:-translate-y-0.5",
  {
    variants: {
      variant: {
        default:
          "border border-[color:color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent)_88%,white)] text-white shadow-[0_16px_30px_-18px_color-mix(in_srgb,var(--accent)_85%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--accent)_78%,white)] hover:shadow-[0_18px_34px_-20px_color-mix(in_srgb,var(--accent)_90%,transparent)]",
        secondary:
          "border border-[color:var(--stroke)] bg-[color:var(--panel-strong)] text-[color:var(--foreground)] shadow-[0_10px_24px_-22px_rgba(0,0,0,0.55)] hover:bg-[color:color-mix(in_srgb,var(--panel-strong)_60%,white)]",
        outline:
          "border border-[color:var(--stroke)] bg-transparent text-[color:var(--foreground)] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] hover:border-[color:color-mix(in_srgb,var(--accent)_30%,var(--stroke))] hover:bg-[color:var(--panel)]",
        ghost:
          "bg-transparent text-[color:var(--foreground)] hover:bg-[color:var(--panel)]",
        destructive:
          "bg-rose-600 text-white hover:bg-rose-500 shadow-[0_10px_24px_-14px_rgba(244,63,94,0.55)]",
      },
      size: {
        default: "h-11 px-4",
        sm: "h-9 rounded-lg px-3",
        lg: "h-12 px-5 text-[15px]",
        icon: "h-10 w-10 rounded-lg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";
