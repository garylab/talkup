CREATE TABLE `recording` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`script_id` integer,
	`topic` text,
	`locale` text DEFAULT 'en' NOT NULL,
	`media_type` text NOT NULL,
	`format` text NOT NULL,
	`mime_type` text,
	`duration_seconds` integer DEFAULT 0 NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL,
	`media_key` text,
	`analysis_status` text DEFAULT 'none' NOT NULL,
	`analysis_error` text,
	`transcript_json` text,
	`analysis_json` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`script_id`) REFERENCES `script`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `recording_user_idx` ON `recording` (`user_id`);--> statement-breakpoint
CREATE INDEX `recording_user_created_idx` ON `recording` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `recording_script_idx` ON `recording` (`script_id`);