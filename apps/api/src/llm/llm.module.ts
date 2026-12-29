import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { FakeLlmClient } from './fake-llm.client.js';
import { LlmClient } from './llm-client.js';
import { OllamaClient } from './ollama.client.js';

const clients: Record<string, new (config: ConfigService) => LlmClient> = {
  ollama: OllamaClient,
  fake: FakeLlmClient,
};

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: LlmClient,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const name = config.get<string>('LLM_PROVIDER') || 'ollama';
        const Client = clients[name];
        if (!Client) throw new Error(`Unknown LLM_PROVIDER: ${name}`);
        return new Client(config);
      },
    },
  ],
  exports: [LlmClient],
})
export class LlmModule {}
