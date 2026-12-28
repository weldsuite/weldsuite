
import React, { useEffect, useRef, useState } from 'react';
import { Input } from '@weldsuite/ui/components/input';
import { EditorProps } from '../types';

interface NumberEditorProps extends EditorProps<number | string> {
  min?: number;
  max?: number;
  step?: number;
}

export function NumberEditor({
  value,
  onCommit,
  onCancel,
  placeholder = '',
  autoFocus = true,
  className,
  min,
  max,
  step,
}: Readonly<NumberEditorProps>) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [localValue, setLocalValue] = useState<string>(value == null ? '' : String(value));

  useEffect(() => {
    if (autoFocus && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [autoFocus]);

  const commit = () => {
    // Half a number ("1e") reads as empty, and an empty cell clears the value.
    if (inputRef.current?.validity.badInput) onCancel();
    else onCommit(localValue);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      commit();
    } else if (e.key === 'Escape') {
      onCancel();
    }
  };

  return (
    <Input
      ref={inputRef}
      type="number"
      value={localValue}
      placeholder={placeholder}
      onChange={(e) => setLocalValue(e.target.value)}
      onBlur={commit}
      onKeyDown={handleKeyDown}
      min={min}
      max={max}
      step={step}
      className={className || 'h-7 text-[14px] border-0 rounded-none shadow-none focus-visible:ring-0 p-0 bg-transparent dark:bg-transparent'}
    />
  );
}
