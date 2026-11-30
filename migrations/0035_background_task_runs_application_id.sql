-- The kit's BackgroundTaskRunDAO (`@rexezuge/d1`) reads and writes `application_id`, the column the
-- Mail-* repos' task-run tables carry and this one's 0030 baseline did not. This is the kit's own
-- BACKGROUND_TASK_RUNS_ADD_APPLICATION_ID, verbatim, applied once. This repo has a single application,
-- so every run keeps a NULL `application_id`; the column and its indexes exist only so the kit DAO's
-- SELECT list and its keyset-paginated listing work against this table.
ALTER TABLE background_task_runs ADD COLUMN application_id TEXT;

CREATE INDEX IF NOT EXISTS idx_btr_app_started
  ON background_task_runs (application_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_btr_type_started
  ON background_task_runs (task_type, started_at DESC);
