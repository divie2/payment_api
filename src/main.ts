import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';   // ← new import
import { AppModule} from './app.module.js';
import { setupApp } from './setup-app.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });   // ← add <NestExpressApplication>
  app.set('trust proxy', 1);   // ← new line: trust one proxy (Caddy) for the real client IP

  setupApp(app)

  await app.listen(process.env.PORT ?? 3000);

}
await bootstrap();
