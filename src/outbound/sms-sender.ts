import { type RetryOptions, retryWithBackoff } from "./retry.ts";
import type { TokenBucket } from "./token-bucket.ts";

export interface SmsSender {
  send(to: string, body: string): Promise<void>;
}

const RETRYABLE_NETWORK_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "EPIPE", "ECONNABORTED"]);

export function isRetryableSendError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const status = "status" in error ? error.status : undefined;
  if (typeof status === "number") return status === 429 || status >= 500;
  const code = "code" in error ? error.code : undefined;
  return typeof code === "string" && RETRYABLE_NETWORK_CODES.has(code);
}

export class RateLimitedSmsSender implements SmsSender {
  readonly #inner: SmsSender;
  readonly #bucket: TokenBucket;
  readonly #retry: Omit<RetryOptions, "isRetryable">;

  constructor(inner: SmsSender, bucket: TokenBucket, retry: Omit<RetryOptions, "isRetryable">) {
    this.#inner = inner;
    this.#bucket = bucket;
    this.#retry = retry;
  }

  send(to: string, body: string): Promise<void> {
    return retryWithBackoff(
      async () => {
        await this.#bucket.acquire();
        await this.#inner.send(to, body);
      },
      { ...this.#retry, isRetryable: isRetryableSendError },
    );
  }
}
