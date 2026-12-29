import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

export const REDIS = Symbol('REDIS');

export const redisUrl = (config: ConfigService) => config.get<string>('REDIS_URL') || 'redis://redis:6379';

export function connect(url: string): Redis {
  // maxRetriesPerRequest: null is what BullMQ workers need.
  const redis = new Redis(url, { maxRetriesPerRequest: null });
  // Errors surface on the command that failed. Logging them here could print arguments.
  redis.on('error', () => {});
  return redis;
}

export async function disconnect(redis: Redis): Promise<void> {
  await redis.quit().catch(() => redis.disconnect());
}

@Global()
@Module({
  providers: [{ provide: REDIS, inject: [ConfigService], useFactory: (c: ConfigService) => connect(redisUrl(c)) }],
  exports: [REDIS],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onApplicationShutdown() {
    await disconnect(this.redis);
  }
}
