import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--fg-muted)] disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs hover:opacity-90',
        primary: 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs hover:opacity-90',
        destructive: 'bg-[var(--danger-bg)] text-[var(--danger-fg)] border border-[var(--danger-border)] hover:opacity-90',
        outline: 'border border-[var(--border)] bg-transparent text-[var(--fg)] hover:bg-[var(--surface)]',
        secondary: 'bg-[var(--surface)] text-[var(--fg)] hover:bg-[var(--border)]/50',
        ghost: 'bg-transparent text-[var(--fg-muted)] hover:bg-[var(--surface)] hover:text-[var(--fg)]',
        link: 'text-[var(--fg)] underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-8 px-3',
        md: 'h-8 px-3',
        sm: 'h-7 rounded-md px-2.5 text-xs',
        lg: 'h-9 rounded-md px-4 text-sm',
        icon: 'h-8 w-8 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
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
    // Slot's props are typed against the hoisted @types/react (v18, pulled in by docs),
    // so keep the polymorphic element untyped here to avoid a cross-version ReactNode clash.
    const Comp = (asChild ? Slot : 'button') as React.ElementType;
    return (
      <Comp ref={ref} className={cn(buttonVariants({ variant, size, className }))} {...props} />
    );
  },
);
Button.displayName = 'Button';
