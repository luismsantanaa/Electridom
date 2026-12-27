import { Injectable, Logger, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ProviderStrategy,
  PromptInput,
  PromptResponse,
} from './interfaces/provider.interface';
import { OllamaProvider } from './providers/ollama.provider';
import { OpenAiProvider } from './providers/openai.provider';

@Injectable()
export class LlmGateway {
  private readonly logger = new Logger(LlmGateway.name);
  private currentProvider: ProviderStrategy;
  private readonly providers: Map<string, ProviderStrategy>;

  constructor(
    private configService: ConfigService,
    @Inject('OllamaProvider') private ollamaProvider: OllamaProvider,
    @Inject('OpenAiProvider') private openaiProvider: OpenAiProvider,
  ) {
    this.providers = new Map<string, ProviderStrategy>([
      ['ollama', this.ollamaProvider],
      ['openai', this.openaiProvider],
    ]);

    // Constructor calls async init but cannot await — defer to first use
    this.initializeProvider().catch(() => {
      // Graceful: no providers available at startup, will retry on first generate()
    });
  }

  private async initializeProvider(): Promise<void> {
    const configuredProvider = this.configService.get<string>(
      'LLM_PROVIDER',
      'ollama',
    );

    // Intentar usar el proveedor configurado
    if (this.providers.has(configuredProvider)) {
      const provider = this.providers.get(configuredProvider)!;
      if (await provider.isAvailable()) {
        this.currentProvider = provider;
        this.logger.log(`Using LLM provider: ${configuredProvider}`);
        return;
      }
    }

    // Fallback: intentar Ollama primero, luego OpenAI
    if (await this.ollamaProvider.isAvailable()) {
      this.currentProvider = this.ollamaProvider;
      this.logger.log('Using fallback provider: ollama');
    } else if (await this.openaiProvider.isAvailable()) {
      this.currentProvider = this.openaiProvider;
      this.logger.log('Using fallback provider: openai');
    } else {
      this.logger.warn(
        'No LLM providers available. LLM features will be disabled until a provider is reachable.',
      );
    }
  }

  async generate(prompt: PromptInput): Promise<PromptResponse> {
    await this.ensureProvider();

    const startTime = Date.now();
    const correlationId = this.generateCorrelationId();

    this.logger.log(
      `[${correlationId}] Generating response with ${this.currentProvider.getProviderName()}`,
    );

    try {
      const response = await this.currentProvider.generate(prompt);

      const duration = Date.now() - startTime;
      this.logger.log(
        `[${correlationId}] Generation completed in ${duration}ms`,
      );

      return response;
    } catch (error) {
      this.logger.error(
        `[${correlationId}] Generation failed: ${error.message}`,
      );

      // Intentar fallback si el proveedor actual falla
      if (
        this.currentProvider.getProviderName() === 'ollama' &&
        (await this.openaiProvider.isAvailable())
      ) {
        this.logger.log(`[${correlationId}] Attempting fallback to OpenAI`);
        this.currentProvider = this.openaiProvider;
        return await this.currentProvider.generate(prompt);
      }

      throw error;
    }
  }

  /** Whether there is a provider, and if the data leaves this server to reach it. */
  async status(): Promise<{ available: boolean; external: boolean }> {
    const available = await this.tryEnsureProvider();
    return {
      available,
      // The gateway turns to OpenAI when the local model fails
      external: available && (await this.openaiProvider.isAvailable()),
    };
  }

  private async ensureProvider(): Promise<void> {
    if (!this.currentProvider) {
      try {
        await this.initializeProvider();
      } catch {
        // ignore — will throw below if still no provider
      }
      if (!this.currentProvider) {
        throw new Error(
          'No LLM providers available. Ensure Ollama or OpenAI is configured and reachable.',
        );
      }
    }
  }

  private async tryEnsureProvider(): Promise<boolean> {
    if (!this.currentProvider) {
      try {
        await this.initializeProvider();
      } catch {
        // ignore
      }
    }
    return !!this.currentProvider;
  }

  private generateCorrelationId(): string {
    return `llm-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }
}
