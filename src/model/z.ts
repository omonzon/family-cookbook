import { z } from 'zod';

// Zod v4 compiles fast parsers with `new Function`, which the app's CSP (no 'unsafe-eval')
// blocks and reports. Jitless mode parses without eval. Import `z` from here, not from 'zod'.
z.config({ jitless: true });

export { z };
