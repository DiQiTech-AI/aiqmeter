import type {
  HttpRequest,
  HttpStreamResponse,
  HttpTransport,
} from "@aiqmeter/core";
import {
  createLinkedAbortHandle,
  extractSafeResponseHeaders,
  mapAbortOrStreamError,
  readableStreamToAsyncIterable,
  singleChunkAsyncIterable,
  TransportError,
} from "./transport-shared";

export { TransportError } from "./transport-shared";

export function createHttpTransport(): HttpTransport {
  return {
    async stream(request: HttpRequest): Promise<HttpStreamResponse> {
      if (typeof globalThis.fetch !== "function") {
        throw new TransportError(
          "network_interrupted",
          "Browser fetch API is unavailable in this environment.",
          { causeCode: "fetch_unavailable" },
        );
      }

      const abortHandle = createLinkedAbortHandle(
        request.timeoutMs,
        request.signal,
      );

      try {
        const init: RequestInit = {
          method: request.method,
          headers: { ...request.headers },
          signal: abortHandle.controller.signal,
          ...(request.body !== undefined ? { body: request.body } : {}),
        };

        const response = await globalThis.fetch(request.url, init);
        abortHandle.resetTimeout();
        const safeHeaders = extractSafeResponseHeaders(response.headers);

        if (response.body && typeof response.body.getReader === "function") {
          return {
            status: response.status,
            headers: safeHeaders,
            streamingSupported: true,
            body: readableStreamToAsyncIterable(
              response.body,
              abortHandle.cleanup,
              (err) =>
                mapAbortOrStreamError(err, abortHandle.getAbortReason(), {
                  webOpaqueTypeErrorAsCors: true,
                }),
              abortHandle.resetTimeout,
            ),
          };
        }

        const buffer = await response.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        return {
          status: response.status,
          headers: safeHeaders,
          streamingSupported: false,
          body: singleChunkAsyncIterable(bytes, abortHandle.cleanup),
        };
      } catch (err) {
        abortHandle.cleanup();
        throw mapAbortOrStreamError(err, abortHandle.getAbortReason(), {
          webOpaqueTypeErrorAsCors: true,
        });
      }
    },
  };
}
