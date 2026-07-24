import { z } from "zod";

const EnvSchema = z.object({
    NODE_ENV: z.enum(['development','test','production']).default('development'),
    PORT: z.coerce.number().default(3000),
    DATABASE_URL: z.string().url().optional(),
    
    OIDC_ISSUER: z.string().url().optional(),
    OIDC_AUDIENCE: z.string().optional(),
    OIDC_JWKS_URI: z.string().url().optional(),
    
    CORS_ORIGINS: z.string().default(''),
    REQUEST_TIMEOUT_MS: z.coerce.number().default(10_000),
    MAX_BODY_BYTES: z.coerce.number().default(100_000),
    
    PAYMENT_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0.2),
});

export type Env = z.infer<typeof EnvSchema>;

export const env: Env = (() => {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    // eslint-disable-next-line no-console
    console.error('Invalid environment:', parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  return parsed.data;
})();