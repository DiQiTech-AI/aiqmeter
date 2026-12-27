export interface SseEvent {
  readonly event: string;
  readonly data: string;
  readonly id?: string;
  readonly retry?: number;
}

/**
 * Pure ES2022 Server-Sent Events (SSE) frame parser.
 * Handles \r\n, \n, and \r line endings across chunk boundaries,
 * multi-line data fields, comment heartbeat lines, and EOF flush.
 */
export class SseStreamParser {
  private lineBuffer = "";
  private trailingCarriageReturn = false;
  private currentEventType = "";
  private dataLines: string[] = [];
  private lastEventId: string | undefined;
  private retryMs: number | undefined;

  push(text: string): readonly SseEvent[] {
    const events: SseEvent[] = [];
    let index = 0;

    if (this.trailingCarriageReturn) {
      this.trailingCarriageReturn = false;
      if (text.length > 0 && text.charCodeAt(0) === 0x0a) {
        index = 1;
      }
    }

    for (; index < text.length; index += 1) {
      const ch = text.charCodeAt(index);
      if (ch === 0x0d) {
        // CR: flush line, and consume following LF if present (even across chunks)
        this.processLine(this.lineBuffer, events);
        this.lineBuffer = "";
        if (index + 1 < text.length) {
          if (text.charCodeAt(index + 1) === 0x0a) {
            index += 1;
          }
        } else {
          this.trailingCarriageReturn = true;
        }
      } else if (ch === 0x0a) {
        this.processLine(this.lineBuffer, events);
        this.lineBuffer = "";
      } else {
        this.lineBuffer += text[index]!;
      }
    }

    return events;
  }

  flush(): readonly SseEvent[] {
    const events: SseEvent[] = [];
    this.trailingCarriageReturn = false;

    if (this.lineBuffer.length > 0) {
      this.processLine(this.lineBuffer, events);
      this.lineBuffer = "";
    }

    const dispatched = this.dispatchPendingEvent();
    if (dispatched !== null) {
      events.push(dispatched);
    }

    return events;
  }

  private processLine(line: string, events: SseEvent[]): void {
    if (line.length === 0) {
      const dispatched = this.dispatchPendingEvent();
      if (dispatched !== null) {
        events.push(dispatched);
      }
      return;
    }

    // Comment / heartbeat line (e.g. ": keep-alive")
    if (line.charCodeAt(0) === 0x3a) {
      return;
    }

    const colonIndex = line.indexOf(":");
    let field: string;
    let value: string;

    if (colonIndex === -1) {
      field = line;
      value = "";
    } else {
      field = line.slice(0, colonIndex);
      value = line.slice(colonIndex + 1);
      if (value.startsWith(" ")) {
        value = value.slice(1);
      }
    }

    if (field === "data") {
      this.dataLines.push(value);
    } else if (field === "event") {
      this.currentEventType = value;
    } else if (field === "id") {
      if (!value.includes("\u0000")) {
        this.lastEventId = value;
      }
    } else if (field === "retry") {
      if (/^\d+$/.test(value)) {
        this.retryMs = Number(value);
      }
    }
  }

  private dispatchPendingEvent(): SseEvent | null {
    if (this.dataLines.length === 0) {
      this.currentEventType = "";
      this.retryMs = undefined;
      return null;
    }

    const eventType =
      this.currentEventType.length > 0 ? this.currentEventType : "message";
    const data = this.dataLines.join("\n");
    const id = this.lastEventId;
    const retry = this.retryMs;

    this.currentEventType = "";
    this.dataLines = [];
    this.retryMs = undefined;

    return {
      event: eventType,
      data,
      ...(id !== undefined ? { id } : {}),
      ...(retry !== undefined ? { retry } : {}),
    };
  }
}
