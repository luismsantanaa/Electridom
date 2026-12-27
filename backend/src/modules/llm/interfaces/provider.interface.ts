export interface PromptInput {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  model?: string;
}

export interface PromptResponse {
  content: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  model: string;
  provider: string;
}

export interface ProviderStrategy {
  generate(prompt: PromptInput): Promise<PromptResponse>;
  isAvailable(): Promise<boolean>;
  getProviderName(): string;
}
