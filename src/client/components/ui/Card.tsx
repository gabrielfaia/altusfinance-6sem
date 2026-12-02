import type { HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode;
  actions?: ReactNode;
  flush?: boolean;
  as?: 'section' | 'div' | 'article';
}

export function Card({ title, actions, flush = false, as: Tag = 'section', className, children, ...rest }: CardProps) {
  return (
    <Tag className={['card', flush && 'card--flush', className].filter(Boolean).join(' ')} {...rest}>
      {(title || actions) && (
        <header className="card__header">
          {title && <h2 className="card__title">{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </Tag>
  );
}
