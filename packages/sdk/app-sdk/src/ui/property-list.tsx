import type { ComponentType, ReactNode } from 'react';
import { cn } from './cn';

/** A record's fields, one `PropertyRow` each, as in the platform's Details tab. */
export function PropertyList({
  children,
  className,
}: Readonly<{ children: ReactNode; className?: string }>) {
  return <dl className={cn('wui-props', className)}>{children}</dl>;
}

export interface PropertyRowProps {
  label: string;
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  /** The value; when it is empty the placeholder shows instead. */
  children?: ReactNode;
  /** Shown in muted text for an empty value, e.g. "Set title…". */
  placeholder?: string;
}

function isEmpty(value: ReactNode): boolean {
  return value === null || value === undefined || value === false || value === '';
}

/** Icon and muted label on the left, the value on the right. */
export function PropertyRow({ label, icon: Icon, children, placeholder }: Readonly<PropertyRowProps>) {
  return (
    <div className="wui-props__row">
      <dt className="wui-props__label">
        {Icon ? <Icon className="wui-props__icon" aria-hidden /> : null}
        <span>{label}</span>
      </dt>
      <dd className="wui-props__value">
        {isEmpty(children) ? (
          <span className="wui-props__placeholder">{placeholder ?? ''}</span>
        ) : (
          children
        )}
      </dd>
    </div>
  );
}

/** A titled group of property rows. */
export function PropertyGroup({
  title,
  children,
  className,
}: Readonly<{ title: string; children: ReactNode; className?: string }>) {
  return (
    <section className={cn('wui-props-group', className)}>
      <h3 className="wui-props-group__title">{title}</h3>
      <PropertyList>{children}</PropertyList>
    </section>
  );
}
