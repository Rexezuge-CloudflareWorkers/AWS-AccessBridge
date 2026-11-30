import { BackgroundTaskRunDAO } from '@rexezuge/d1';
import type { TaskRunRecorder } from '@rexezuge/runtime';

/**
 * The run recorder a pruning task hands the kit.
 *
 * The kit's `AbstractPruningTask` is `@final` over `handle`, so it cannot capture `env` the way {@link CronTask} does; the
 * registry builds each task per run with the binding instead. `BackgroundTaskRunDAO` satisfies the recorder port structurally.
 */
function pruningRunRecorder(database: D1Database): TaskRunRecorder {
  return new BackgroundTaskRunDAO(database);
}

export { pruningRunRecorder };
