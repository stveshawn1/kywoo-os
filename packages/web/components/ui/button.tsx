import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "@/lib/utils";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "glass" | "ghost";
  size?: "sm" | "md" | "lg";
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant = "glass", size = "md", asChild = false, ...props },
    ref
  ) => {
    const Comp = asChild ? Slot : "button";

    return (
      <Comp
        className={cn(
          // Base styles
          "inline-flex items-center justify-center gap-2 transition-all duration-200",
          "disabled:pointer-events-none disabled:opacity-40",

          // Variant styles — all liquid glass, no solid fills
          variant === "glass" &&
            "btn-glass rounded-pill typo-body-strong",
          variant === "ghost" &&
            "hover:bg-glass-bg rounded-[10px] typo-body text-kw-secondary",

          // Size styles
          size === "sm" && "px-3 py-1.5 text-sm",
          size === "md" && "px-4 py-2",
          size === "lg" && "px-6 py-3",

          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button };
