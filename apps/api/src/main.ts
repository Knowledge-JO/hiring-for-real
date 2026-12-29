import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

const app = await NestFactory.create(AppModule);
const origin = process.env.WEB_ORIGIN;
if (origin) app.enableCors({ origin: [origin.replace(/\/+$/, '')], methods: ['GET', 'POST', 'DELETE'] });
app.enableShutdownHooks();
await app.listen(Number(process.env.PORT) || 3001);
