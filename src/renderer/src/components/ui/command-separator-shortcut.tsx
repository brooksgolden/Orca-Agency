import * as React from 'react'
import type { VariantProps } from 'class-variance-authority'
import { Command as CommandPrimitive } from 'cmdk'
import { cn } from '@/lib/class-names'
import { commandSeparatorVariants } from './command-list-variants'

export function CommandSeparator({
  className,
  variant,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Separator> &
  VariantProps<typeof commandSeparatorVariants>) {
  return (
    <CommandPrimitive.Separator
      data-slot="command-separator"
      className={cn(commandSeparatorVariants({ variant }), className)}
      {...props}
    />
  )
}

/** Right-aligned shortcut label; the same treatment as DropdownMenuShortcut. */
export function CommandShortcut({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="command-shortcut"
      className={cn(
        'ml-auto shrink-0 whitespace-nowrap text-[11px] tracking-normal text-muted-foreground/85',
        className
      )}
      {...props}
    />
  )
}
