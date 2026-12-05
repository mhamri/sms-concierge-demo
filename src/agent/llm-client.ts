import Anthropic from "@anthropic-ai/sdk";

export type LlmRequest = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
export type LlmResponse = Pick<Anthropic.Beta.BetaMessage, "content" | "stop_reason">;

export interface LlmClient {
  createMessage(request: LlmRequest): Promise<LlmResponse>;
}

export class AnthropicLlmClient implements LlmClient {
  readonly #client: Anthropic;

  constructor(apiKey: string) {
    this.#client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 2 });
  }

  createMessage(request: LlmRequest): Promise<LlmResponse> {
    return this.#client.beta.messages.create(request);
  }
}
