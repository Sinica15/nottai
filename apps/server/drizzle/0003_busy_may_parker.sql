CREATE TABLE `engine_runs` (
	`run_id` text PRIMARY KEY NOT NULL,
	`engine_run_id` text,
	`thread_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request_body` text NOT NULL,
	`harness` text,
	`model` text,
	`last_seq` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `engine_threads` (
	`conversation_id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`store_id` text NOT NULL,
	`workspace_root` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE no action
);
