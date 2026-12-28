/** Letters outside ASCII that decoded, against the replacement characters of bytes that did not. */
function mostlyValid(text: string): boolean {
  let valid = 0;
  let broken = 0;
  for (const ch of text) {
    if (ch === '\uFFFD') broken += 1;
    else if (ch > '\u007F') valid += 1;
  }
  return valid > broken;
}

/**
 * Decodes an uploaded text file:
 *
 * - a UTF-16 byte-order mark (Excel "Unicode Text" and some bank exports)
 *   selects UTF-16;
 * - bytes that are not UTF-8 are read as Windows-1252, which Excel writes for
 *   plain "CSV" on Windows (as UTF-8 every accented letter would be lost). A UTF-8 file
 *   with only a few damaged bytes stays UTF-8;
 * - anything else is UTF-8. `Blob.text()` alone always assumes UTF-8.
 */
export function decodeText(bytes: Uint8Array): string {
  // TextDecoder strips the byte-order mark by default.
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const utf8 = new TextDecoder('utf-8').decode(bytes);
    return mostlyValid(utf8) ? utf8 : new TextDecoder('windows-1252').decode(bytes);
  }
}

export function readTextFile(file: Blob): Promise<string> {
  return file.arrayBuffer().then((buffer) => decodeText(new Uint8Array(buffer)));
}
