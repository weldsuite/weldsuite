import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useDropzone, type DropzoneOptions, type DropzoneState } from 'react-dropzone';
import { UploadIcon } from 'lucide-react';

import { cn } from '@weldsuite/ui/lib/utils';
import { fillTemplate, formatList, formatNumber, pluralText } from '@weldsuite/ui/lib/ui-text';
import { Button } from '@weldsuite/ui/components/button';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';

interface DropzoneContextValue {
  state: DropzoneState;
  accept?: DropzoneOptions['accept'];
  maxFiles?: number;
  maxSize?: number;
  src?: File[];
}

const DropzoneContext = createContext<DropzoneContextValue | null>(null);

function useDropzoneContext() {
  const ctx = useContext(DropzoneContext);
  if (!ctx) throw new Error('Dropzone subcomponents must be used within <Dropzone>');
  return ctx;
}

export interface DropzoneProps extends Omit<DropzoneOptions, 'onDrop'> {
  src?: File[];
  className?: string;
  children?: ReactNode;
  onDrop?: DropzoneOptions['onDrop'];
}

export function Dropzone({
  accept,
  maxFiles,
  maxSize,
  minSize,
  multiple = true,
  disabled,
  noClick,
  noDrag,
  noDragEventsBubbling,
  noKeyboard,
  preventDropOnDocument,
  src,
  className,
  children,
  onDrop,
  ...rest
}: Readonly<DropzoneProps>) {
  const state = useDropzone({
    accept,
    maxFiles,
    maxSize,
    minSize,
    multiple,
    disabled,
    noClick,
    noDrag,
    noDragEventsBubbling,
    noKeyboard,
    preventDropOnDocument,
    onDrop,
    ...rest,
  });

  const contextValue = useMemo(
    () => ({
      state,
      accept,
      maxFiles,
      maxSize,
      src,
    }),
    [state, accept, maxFiles, maxSize, src]
  );

  return (
    <DropzoneContext.Provider value={contextValue}>
      <Button
        type="button"
        variant="outline"
        {...state.getRootProps()}
        className={cn(
          'relative h-auto w-full flex-col overflow-hidden px-8 py-12 border-dashed',
          state.isDragActive && 'outline outline-1 outline-primary',
          className,
        )}
        disabled={disabled}
      >
        <input {...state.getInputProps()} />
        {children}
      </Button>
    </DropzoneContext.Provider>
  );
}

export function DropzoneEmptyState({ className }: Readonly<{ className?: string }>) {
  const { src, accept, maxSize, maxFiles } = useDropzoneContext();
  const { dropzone: labels, locale } = useUiLabels();

  if (src && src.length > 0) return null;

  // "Accepts .png and .jpg up to 5 MB, max 3 files"
  const limits = [
    accept ? fillTemplate(labels.accepts, { types: formatList(locale, Object.keys(accept)) }) : '',
    maxSize
      ? fillTemplate(labels.maxSize, {
          size: formatNumber(locale, maxSize / 1024 / 1024, { maximumFractionDigits: 0 }),
        })
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  const caption = [limits, maxFiles && maxFiles > 0 ? pluralText(locale, maxFiles, labels.maxFiles) : '']
    .filter(Boolean)
    .join(', ');

  return (
    <div className={cn('flex flex-col items-center justify-center gap-2.5 text-center', className)}>
      <div className="flex items-center justify-center text-muted-foreground">
        <UploadIcon className="size-4" />
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">{labels.uploadFile}</p>
        <p className="text-muted-foreground text-xs">{labels.dragAndDrop}</p>
        {caption && <p className="text-muted-foreground text-xs">{caption}</p>}
      </div>
    </div>
  );
}

export function DropzoneContent({
  className,
  children,
}: Readonly<{
  className?: string;
  children?: ReactNode;
}>) {
  const { src } = useDropzoneContext();
  if (!src || src.length === 0) return null;
  return <div className={cn('flex flex-col items-center gap-2', className)}>{children}</div>;
}
