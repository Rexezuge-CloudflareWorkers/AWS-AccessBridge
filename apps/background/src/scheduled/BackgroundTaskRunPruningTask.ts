import { BackgroundTaskRunDAO } from '@rexezuge/d1';
import { AbstractPruningTask } from '@rexezuge/runtime';
import type { PruningTarget, TaskRunRecorder } from '@rexezuge/runtime';
import { ConfigurationManager } from '@aws-access-bridge/backend-runtime/config';
import type { IEnv } from './CronTask';
import { pruningRunRecorder } from './pruning';

class BackgroundTaskRunPruningTask extends AbstractPruningTask<BackgroundTaskRunPruningTaskEnv> {
  constructor(private readonly database: D1Database) {
    super();
  }

  protected override getTaskType(): string {
    return 'background-task-run-pruning';
  }

  protected override createRunRecorder(): TaskRunRecorder {
    return pruningRunRecorder(this.database);
  }

  protected retentionDays(env: BackgroundTaskRunPruningTaskEnv): number {
    return ConfigurationManager.processing.getTaskRunRetentionDays(env);
  }

  protected override batchSize(env: BackgroundTaskRunPruningTaskEnv): number {
    return ConfigurationManager.processing.getPruneBatchSize(env);
  }

  protected createTarget(env: BackgroundTaskRunPruningTaskEnv): PruningTarget {
    return new BackgroundTaskRunDAO(env.ACCESS_BRIDGE_DB);
  }
}

interface BackgroundTaskRunPruningTaskEnv extends IEnv {
  BACKGROUND_TASK_RUN_RETENTION_DAYS?: string;
  ACCESS_BRIDGE_DB: D1Database;
}

export { BackgroundTaskRunPruningTask };
