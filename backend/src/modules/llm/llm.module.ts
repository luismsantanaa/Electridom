import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LlmGateway } from './llm.gateway';
import { OllamaProvider } from './providers/ollama.provider';
import { OpenAiProvider } from './providers/openai.provider';

@Module({
  imports: [ConfigModule],
  providers: [
    LlmGateway,
    { provide: 'OllamaProvider', useClass: OllamaProvider },
    { provide: 'OpenAiProvider', useClass: OpenAiProvider },
  ],
  exports: [LlmGateway],
})
export class LlmModule {}
