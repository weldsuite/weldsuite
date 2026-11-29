import { describe, expect, it } from 'vitest';
import { formatFileSize } from './format-file-size';

describe('formatFileSize', () => {
  it('shows a small file in KB, not as 0.0 MB', () => {
    expect(formatFileSize(48_000)).toBe('47 KB');
    expect(formatFileSize(1024)).toBe('1 KB');
  });

  it('shows bytes under 1 KB', () => {
    expect(formatFileSize(0)).toBe('0 B');
    expect(formatFileSize(512)).toBe('512 B');
  });

  it('shows megabytes and gigabytes with one decimal', () => {
    expect(formatFileSize(1024 * 1024)).toBe('1.0 MB');
    expect(formatFileSize(5.5 * 1024 * 1024)).toBe('5.5 MB');
    expect(formatFileSize(3 * 1024 ** 3)).toBe('3.0 GB');
  });

  it('shows nothing for a size that is not a number', () => {
    expect(formatFileSize(Number.NaN)).toBe('');
  });
});
