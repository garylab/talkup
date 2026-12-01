import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { cache } from "react";
import { getDb } from "./db/client";
import { user, session, account, verification } from "./db/schema";

/**
 * Auth config comes off the Cloudflare env, same as every other binding and
 * secret in this codebase (see db/client.ts, ai.ts, news.ts, speech.ts).
 *
 * Deliberately not process.env: under `next dev` that is populated by Next's
 * .env.local loader, not by .dev.vars, so reading it here would mean keeping
 * the same secrets in two files and would fail with a misleading
 * CLIENT_ID_AND_SECRET_REQUIRED when they drifted.
 */
function authEnv() {
  const { env } = getCloudflareContext();
  return env as unknown as {
    BETTER_AUTH_SECRET?: string;
    BETTER_AUTH_URL?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
  };
}

export const getAuth = cache(() => {
  const env = authEnv();
  const options: BetterAuthOptions = {
    database: drizzleAdapter(getDb(), {
      provider: "sqlite",
      schema: { user, session, account, verification },
    }),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [
      "https://talkup.garymeng.com",
      "http://localhost:3000",
    ],
    emailAndPassword: { enabled: true, autoSignIn: true },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID ?? "",
        clientSecret: env.GOOGLE_CLIENT_SECRET ?? "",
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
    },
    advanced: {
      database: {
        // Let SQLite assign integer ids via AUTOINCREMENT instead of having
        // better-auth generate random 32-char strings.
        generateId: false,
      },
    },
  };
  return betterAuth(options);
});
