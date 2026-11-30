import { AuditLogDAO } from '@aws-access-bridge/backend-data/dao/AuditLogDAO';
import { ConfigurationManager } from '@aws-access-bridge/backend-runtime/config';
import { AbstractPruningTask } from '@rexezuge/runtime';
import type { PruningTarget, TaskRunRecorder } from '@rexezuge/runtime';
import type { IEnv } from './CronTask';
import { pruningRunRecorder } from './pruning';

class AuditLogCleanupTask extends AbstractPruningTask<AuditLogCleanupTaskEnv> {
  constructor(private readonly database: D1Database) {
    super();
  }

  protected override getTaskType(): string {
    return 'audit-log-cleanup';
  }

  protected override createRunRecorder(): TaskRunRecorder {
    return pruningRunRecorder(this.database);
  }

  protected retentionDays(env: AuditLogCleanupTaskEnv): number {
    return ConfigurationManager.audit.getRetentionDays(env);
  }

  protected override batchSize(env: AuditLogCleanupTaskEnv): number {
    return ConfigurationManager.processing.getPruneBatchSize(env);
  }

  protected createTarget(env: AuditLogCleanupTaskEnv): PruningTarget {
    return new AuditLogDAO(env.ACCESS_BRIDGE_DB);
  }
}

interface AuditLogCleanupTaskEnv extends IEnv {
  AUDIT_LOG_RETENTION_DAYS?: string;
  ACCESS_BRIDGE_DB: D1Database;
}

export { AuditLogCleanupTask };
