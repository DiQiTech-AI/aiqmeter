import { describe, expect, it } from "vitest";
import {
  decodeUtf8,
  encodeUtf8,
  sha256Hex,
  SseStreamParser,
  Utf8StreamDecoder,
} from "../src/index";

describe("Utf8StreamDecoder and encodeUtf8", () => {
  it("decodes Chinese and Emoji split across arbitrary byte boundaries", () => {
    const sample = "你好，AIQMeter！🚀👨‍👩‍👧‍👦";
    const bytes = encodeUtf8(sample);

    // Feed 1 byte at a time to stress multibyte state preservation
    const decoder = new Utf8StreamDecoder();
    let result = "";
    for (let i = 0; i < bytes.length; i += 1) {
      result += decoder.decode(bytes.subarray(i, i + 1));
    }
    result += decoder.flush();

    expect(result).toBe(sample);
  });

  it("replaces invalid byte sequences and truncated EOF tails with U+FFFD", () => {
    const decoder = new Utf8StreamDecoder();
    // 0xFF is invalid; 0xE4 0xBD is a truncated 3-byte Chinese character
    const invalid = new Uint8Array([0x41, 0xff, 0x42, 0xe4, 0xbd]);
    const out = decoder.decode(invalid) + decoder.flush();
    expect(out).toBe("A\uFFFDB\uFFFD");
  });

  it("handles overlong and surrogate byte sequences safely", () => {
    // 0xE0 0x80 0xAF (overlong '/'), 0xED 0xA0 0x80 (UTF-16 surrogate), 0xF0 0x80 0x80 0xAF
    const bytes = new Uint8Array([0xe0, 0x80, 0xaf, 0xed, 0xa0, 0x80, 0xf0, 0x80, 0x80, 0xaf]);
    const decoded = decodeUtf8(bytes);
    expect(decoded).toContain("\uFFFD");
    expect(decoded).not.toContain("/");
  });

  it("strips leading UTF-8 BOM by default and keeps it when ignoreBOM is true", () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, 0x4f, 0x4b]);
    expect(decodeUtf8(withBom)).toBe("OK");

    const keepBomDecoder = new Utf8StreamDecoder({ ignoreBOM: true });
    expect(keepBomDecoder.decode(withBom) + keepBomDecoder.flush()).toBe("\uFEFFOK");
  });

  it("encodes lone surrogates as U+FFFD", () => {
    const loneHigh = String.fromCharCode(0xd800);
    const loneLow = String.fromCharCode(0xdc00);
    expect(decodeUtf8(encodeUtf8(`${loneHigh}x${loneLow}`))).toBe("\uFFFDx\uFFFD");
  });
});

describe("sha256Hex", () => {
  it("matches NIST FIPS 180-4 test vectors", () => {
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Hex("你好")).toBe(
      "670d9743542cae3ea7ebe36af56bd53648b0a1126162e78d81a32934a711302e",
    );
  });
});

describe("SseStreamParser", () => {
  it("parses CRLF, LF, multi-line data, event types, id, retry, and ignores heartbeats", () => {
    const parser = new SseStreamParser();
    const chunks = [
      ": keep-alive\r\n",
      "event: custom\r",
      "\nid: 42\r\nretry: 1500\r\n",
      "data: line1\r\n",
      "data:  line2\r\n\r\n",
      "data: final-without-blank-line",
    ];

    const collected = [];
    for (const chunk of chunks) {
      collected.push(...parser.push(chunk));
    }
    collected.push(...parser.flush());

    expect(collected).toEqual([
      {
        event: "custom",
        data: "line1\n line2",
        id: "42",
        retry: 1500,
      },
      {
        event: "message",
        data: "final-without-blank-line",
        id: "42",
      },
    ]);
  });

  it("ignores empty frames that have no data lines", () => {
    const parser = new SseStreamParser();
    const events = [
      ...parser.push(": comment\n\nevent: ping\n\ndata: hello\n\n"),
      ...parser.flush(),
    ];
    expect(events).toEqual([{ event: "message", data: "hello" }]);
  });
});
