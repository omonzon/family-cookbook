import { createApp } from './app';
import type { Env } from './env';

// The Durable Object classes must be exported by the Worker's main module (wrangler.jsonc migrations).
export { DailyQuotaCounter } from './dailyQuotaObject';

const app = createApp({ fetch: (input, init) => fetch(input, init), now: () => Date.now() });

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => app.fetch(request, env, ctx),
} satisfies ExportedHandler<Env>;
