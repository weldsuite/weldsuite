import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export type ButtonVariant = 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link';
/** `icon-sm` is 32px and `icon-xs` 28px, as the platform's toolbar and panel header buttons. */
export type ButtonSize = 'default' | 'sm' | 'lg' | 'icon' | 'icon-sm' | 'icon-xs';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children?: ReactNode;
}

const variantClass: Record<ButtonVariant, string> = {
  default: '',
  destructive: 'wui-btn--destructive',
  outline: 'wui-btn--outline',
  secondary: 'wui-btn--secondary',
  ghost: 'wui-btn--ghost',
  link: 'wui-btn--link',
};

const sizeClass: Record<ButtonSize, string> = {
  default: '',
  sm: 'wui-btn--sm',
  lg: 'wui-btn--lg',
  icon: 'wui-btn--icon',
  'icon-sm': 'wui-btn--icon wui-btn--icon-sm',
  'icon-xs': 'wui-btn--icon wui-btn--icon-xs',
};

/** Suite-styled button (platform Button variants). */
export function Button({
  variant = 'default',
  size = 'default',
  className,
  type = 'button',
  ...props
}: Readonly<ButtonProps>) {
  return (
    <button
      type={type}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn('wui-btn', variantClass[variant], sizeClass[size], className)}
      {...props}
    />
  );
}
