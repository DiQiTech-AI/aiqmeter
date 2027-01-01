import { fetch } from "expo/fetch";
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
} from "./transport-shared";

export { TransportError } from "./transport-shared";

export function createHttpTransport(): HttpTransport {
  return {
    async stream(request: HttpRequest): Promise<HttpStreamResponse> {
      const abortHandle = createLinkedAbortHandle(
        request.timeoutMs,
        request.signal,
      );

      try {
        const init: Parameters<typeof fetch>[1] = {
          method: request.method,
          headers: { ...request.headers },
          signal: abortHandle.controller.signal,
          ...(request.body !== undefined ? { body: request.body } : {}),
        };

        const response = await fetch(request.url, init);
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
                  webOpaqueTypeErrorAsCors: false,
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
          webOpaqueTypeErrorAsCors: false,
        });
      }
    },
  };
}
