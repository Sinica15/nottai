CREATE TABLE `studio_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`doc_id` text NOT NULL,
	`actor` text NOT NULL,
	`run_id` text,
	`mode` text NOT NULL,
	`status` text NOT NULL,
	`ops` text DEFAULT '[]' NOT NULL,
	`changes` text DEFAULT '[]' NOT NULL,
	`inverse` text DEFAULT '[]' NOT NULL,
	`errors` text DEFAULT '[]' NOT NULL,
	`refs` text DEFAULT '{}' NOT NULL,
	`cursor` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `studio_docs` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`workspace_id` text,
	`state` text NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
