const REPLACEMENT_CHAR = "\uFFFD";

/**
 * Pure ES2022 UTF-8 encoder (no TextEncoder / DOM / Node Buffer dependency).
 */
export function encodeUtf8(input: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const codeUnit = input.charCodeAt(i);
    if (codeUnit < 0x80) {
      bytes.push(codeUnit);
    } else if (codeUnit < 0x800) {
      bytes.push(0xc0 | (codeUnit >> 6), 0x80 | (codeUnit & 0x3f));
    } else if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        const codePoint =
          0x10000 + ((codeUnit - 0xd800) << 10) + (next - 0xdc00);
        bytes.push(
          0xf0 | (codePoint >> 18),
          0x80 | ((codePoint >> 12) & 0x3f),
          0x80 | ((codePoint >> 6) & 0x3f),
          0x80 | (codePoint & 0x3f),
        );
        i += 1;
      } else {
        // Lone high surrogate -> U+FFFD
        bytes.push(0xef, 0xbf, 0xbd);
      }
    } else if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      // Lone low surrogate -> U+FFFD
      bytes.push(0xef, 0xbf, 0xbd);
    } else {
      bytes.push(
        0xe0 | (codeUnit >> 12),
        0x80 | ((codeUnit >> 6) & 0x3f),
        0x80 | (codeUnit & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

/**
 * Pure ES2022 streaming UTF-8 decoder following the WHATWG Encoding Standard.
 * Correctly preserves incomplete multibyte sequences across chunks and emits
 * U+FFFD for invalid byte sequences or truncated tails on flush().
 */
export class Utf8StreamDecoder {
  private codePoint = 0;
  private bytesSeen = 0;
  private bytesNeeded = 0;
  private lowerBoundary = 0x80;
  private upperBoundary = 0xbf;
  private bomChecked = false;
  private readonly ignoreBOM: boolean;

  constructor(options?: { readonly ignoreBOM?: boolean }) {
    this.ignoreBOM = options?.ignoreBOM ?? false;
  }

  decode(chunk: Uint8Array): string {
    let output = "";

    for (let i = 0; i < chunk.length; i += 1) {
      const byte = chunk[i]!;

      if (this.bytesNeeded === 0) {
        if (byte <= 0x7f) {
          output += String.fromCharCode(byte);
          this.bomChecked = true;
        } else if (byte >= 0xc2 && byte <= 0xdf) {
          this.bytesNeeded = 1;
          this.codePoint = byte & 0x1f;
          this.lowerBoundary = 0x80;
          this.upperBoundary = 0xbf;
        } else if (byte >= 0xe0 && byte <= 0xef) {
          if (byte === 0xe0) this.lowerBoundary = 0xa0;
          else if (byte === 0xed) this.upperBoundary = 0x9f;
          else {
            this.lowerBoundary = 0x80;
            this.upperBoundary = 0xbf;
          }
          this.bytesNeeded = 2;
          this.codePoint = byte & 0x0f;
        } else if (byte >= 0xf0 && byte <= 0xf4) {
          if (byte === 0xf0) this.lowerBoundary = 0x90;
          else if (byte === 0xf4) this.upperBoundary = 0x8f;
          else {
            this.lowerBoundary = 0x80;
            this.upperBoundary = 0xbf;
          }
          this.bytesNeeded = 3;
          this.codePoint = byte & 0x07;
        } else {
          output += REPLACEMENT_CHAR;
          this.bomChecked = true;
        }
        continue;
      }

      if (byte < this.lowerBoundary || byte > this.upperBoundary) {
        this.resetSequence();
        output += REPLACEMENT_CHAR;
        this.bomChecked = true;
        // Re-process the current byte as a fresh lead byte
        i -= 1;
        continue;
      }

      this.lowerBoundary = 0x80;
      this.upperBoundary = 0xbf;
      this.codePoint = (this.codePoint << 6) | (byte & 0x3f);
      this.bytesSeen += 1;

      if (this.bytesSeen === this.bytesNeeded) {
        const cp = this.codePoint;
        this.resetSequence();
        if (!this.bomChecked && !this.ignoreBOM && cp === 0xfeff) {
          this.bomChecked = true;
          continue;
        }
        this.bomChecked = true;
        output += String.fromCodePoint(cp);
      }
    }

    return output;
  }

  flush(): string {
    if (this.bytesNeeded > 0) {
      this.resetSequence();
      return REPLACEMENT_CHAR;
    }
    return "";
  }

  private resetSequence(): void {
    this.codePoint = 0;
    this.bytesSeen = 0;
    this.bytesNeeded = 0;
    this.lowerBoundary = 0x80;
    this.upperBoundary = 0xbf;
  }
}

export function decodeUtf8(bytes: Uint8Array): string {
  const decoder = new Utf8StreamDecoder();
  return decoder.decode(bytes) + decoder.flush();
}
