import * as React from "react";
import { cn } from "@/lib/utils";

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "w-full glass-input",
          "px-3 py-2.5 typo-body",
          "text-kw-primary placeholder:text-kw-tertiary",
          "focus:outline-none focus:ring-1 focus:ring-annotation/30",
          "hover:bg-glass-bg-hover transition-all duration-200",
          "disabled:cursor-not-allowed disabled:opacity-40",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
