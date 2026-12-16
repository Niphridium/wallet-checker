import { z } from "zod";

// The content policy has no 'unsafe-eval'. Without this, zod tries `new Function` before its first object parse,
// and the browser reports a policy violation even though zod catches the error. Import z from here, not from "zod".
z.config({ jitless: true });

export { z };
