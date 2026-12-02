import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "border border-input bg-background hover:bg-accent hover:text-accent-foreground",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-md px-3",
        lg: "h-11 rounded-md px-8",
        icon: "h-10 w-10",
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
  loading?: boolean;
  loadingLabel?: string;
  autoLoading?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, loadingLabel = "Carregando...", autoLoading = true,
    disabled, onClick, children, ...props }, ref) => {
    const [internalLoading, setInternalLoading] = React.useState(false);
    const pendingRef = React.useRef(false);
    const busy = loading || internalLoading;

    const handleClick: React.MouseEventHandler<HTMLButtonElement> = event => {
      if (pendingRef.current || busy) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      const result = onClick?.(event) as unknown;
      if (!autoLoading || !result || typeof (result as PromiseLike<unknown>).then !== "function") return;

      pendingRef.current = true;
      setInternalLoading(true);
      const release = () => {
        pendingRef.current = false;
        setInternalLoading(false);
      };
      void Promise.resolve(result).then(release, release);
    };

    if (asChild) {
      return (
        <Slot
          className={cn(buttonVariants({ variant, size, className }))}
          ref={ref}
          aria-disabled={disabled || undefined}
          onClick={onClick}
          {...props}
        >
          {children}
        </Slot>
      );
    }

    return (
      <button
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        disabled={disabled || busy}
        aria-disabled={disabled || busy || undefined}
        aria-busy={busy || undefined}
        onClick={handleClick}
        {...props}
      >
        {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
        {busy
          ? size === "icon" ? <span className="sr-only">{loadingLabel}</span> : loadingLabel
          : children}
      </button>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
