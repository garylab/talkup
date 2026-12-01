import {
  sqliteTable,
  text,
  integer,
  index,
} from "drizzle-orm/sqlite-core";
import type { SpeechAnalysis, Transcript } from "@/types";

// === Better Auth tables (SQLite types) ===
// All ids are INTEGER auto-increment so we get monotonic compact keys.
// Better-Auth is configured with `advanced.database.useNumberId = true`
// so it expects integer ids.

export const user = sqliteTable("user", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const session = sqliteTable("session", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: integer("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = sqliteTable("account", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: integer("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", {
    mode: "timestamp_ms",
  }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", {
    mode: "timestamp_ms",
  }),
  scope: text("scope"),
  password: text("password"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const verification = sqliteTable("verification", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// === App tables ===
// Embeddings live in Cloudflare Vectorize, not in D1.
// embeddingUpdatedAt is a hint for the UI; actual vector lookups go through env.VECTORIZE.

export const collection = sqliteTable(
  "collection",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    isDefault: integer("is_default", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [index("collection_user_idx").on(t.userId)],
);

export const script = sqliteTable(
  "script",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    collectionId: integer("collection_id")
      .notNull()
      .references(() => collection.id, { onDelete: "cascade" }),
    title: text("title"),
    content: text("content").notNull().default(""),
    status: text("status", {
      enum: ["draft", "unrecorded", "recording", "recorded", "published"],
    })
      .notNull()
      .default("draft"),
    source: text("source", { enum: ["user", "ai"] })
      .notNull()
      .default("user"),
    embeddingUpdatedAt: integer("embedding_updated_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [index("script_collection_idx").on(t.collectionId)],
);

export type User = typeof user.$inferSelect;
export type Collection = typeof collection.$inferSelect;
export type Script = typeof script.$inferSelect;

// === TalkUp: practice recordings ===
// Metadata lives here; the audio/video blob itself lives in R2 under
// `recordings/<userId>/<recordingId>.<ext>` (binding: MEDIA).

export const recording = sqliteTable(
  "recording",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Optional link to the script this take was reading from — the reason the
    // two apps are worth merging. Kept nullable: most practice is freeform,
    // and deleting a script shouldn't delete the recording of it.
    scriptId: integer("script_id").references(() => script.id, {
      onDelete: "set null",
    }),
    topic: text("topic"),
    locale: text("locale").notNull().default("en"),
    mediaType: text("media_type", { enum: ["audio", "video"] }).notNull(),
    format: text("format", { enum: ["mp4", "webm"] }).notNull(),
    mimeType: text("mime_type"),
    durationSeconds: integer("duration_seconds").notNull().default(0),
    sizeBytes: integer("size_bytes").notNull().default(0),
    // R2 object key. Null until the blob upload lands, so the UI can show a
    // row as "uploading" rather than pretending it is playable.
    mediaKey: text("media_key"),
    analysisStatus: text("analysis_status", {
      enum: [
        "none",
        "pending",
        "extracting",
        "transcribing",
        "analyzing",
        "complete",
        "error",
      ],
    })
      .notNull()
      .default("none"),
    analysisError: text("analysis_error"),
    // Read whole and never queried by field, so JSON columns buy us the same
    // thing normalised tables would, minus the joins.
    transcriptJson: text("transcript_json", { mode: "json" }).$type<Transcript>(),
    analysisJson: text("analysis_json", { mode: "json" }).$type<SpeechAnalysis>(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index("recording_user_idx").on(t.userId),
    index("recording_user_created_idx").on(t.userId, t.createdAt),
    index("recording_script_idx").on(t.scriptId),
  ],
);

export type Recording = typeof recording.$inferSelect;
