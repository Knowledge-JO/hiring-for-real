import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { trustProxy } from './proxy.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule);
app.set('trust proxy', trustProxy(process.env.TRUSTED_PROXY));
const origin = process.env.WEB_ORIGIN;
if (origin) app.enableCors({ origin: [origin.replace(/\/+$/, '')], methods: ['GET', 'POST', 'DELETE'] });
app.enableShutdownHooks();
await app.listen(Number(process.env.PORT) || 3001);
