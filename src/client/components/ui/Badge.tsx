import type { HTMLAttributes } from 'react';

export type BadgeVariant = 'neutral' | 'success' | 'danger' | 'warning';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function Badge({ variant = 'neutral', className, ...rest }: BadgeProps) {
  return <span className={['badge', `badge--${variant}`, className].filter(Boolean).join(' ')} {...rest} />;
}
