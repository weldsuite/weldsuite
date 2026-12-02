import { describe, expect, it } from 'vitest';
import {
  AudioLines,
  Braces,
  Database,
  File,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Presentation,
} from 'lucide-react';
import {
  FilledImageIcon,
  FilledVideoIcon,
  attachmentApp,
  attachmentIcon,
  attachmentIconColor,
} from './attachment-icon';

describe('attachmentApp', () => {
  it.each([
    ['PO-88213.pdf', 'welddocs'],
    ['Order-terms.docx', 'welddocs'],
    ['Q4-forecast.xlsx', 'weldsheets'],
    ['Warehouse.jpg', undefined],
  ])('shows the app mark for %s', (fileName, app) => {
    expect(attachmentApp(fileName)).toBe(app);
  });
});

describe('attachmentIconColor', () => {
  it('colours the icons that have a colour and leaves the rest grey', () => {
    expect(attachmentIconColor(FilledImageIcon)).toBe('text-[#ea4335]');
    expect(attachmentIconColor(FilledVideoIcon)).toBe('text-[#ea4335]');
    expect(attachmentIconColor(AudioLines)).toBe('text-[#3b82f6]');
    expect(attachmentIconColor(Braces)).toBe('text-[#0d9488]');
    expect(attachmentIconColor(Database)).toBe('text-[#f97316]');
    expect(attachmentIconColor(FileArchive)).toBe('text-muted-foreground');
  });
});

describe('attachmentIcon', () => {
  it.each([
    ['PO-88213.pdf', File],
    ['Northwind-partnership-draft.docx', FileText],
    ['Q4-forecast.XLSX', FileSpreadsheet],
    ['Kickoff.pptx', Presentation],
    ['Warehouse.jpg', FilledImageIcon],
    ['Product-demo.mp4', FilledVideoIcon],
    ['Voicemail.m4a', AudioLines],
    ['Brand-assets.zip', FileArchive],
    ['Order-export.json', Braces],
    ['Inventory-backup.sql', Database],
    ['data.bin', Database],
  ])('picks the icon of %s by its extension', (fileName, icon) => {
    expect(attachmentIcon(fileName)).toBe(icon);
  });

  it('falls back to the MIME type, then to the plain file icon', () => {
    expect(attachmentIcon('scan', 'image/png')).toBe(FilledImageIcon);
    expect(attachmentIcon('recording', 'audio/mpeg')).toBe(AudioLines);
    expect(attachmentIcon('winmail.xyz', 'application/octet-stream')).toBe(File);
    expect(attachmentIcon('.hidden')).toBe(File);
  });
});
