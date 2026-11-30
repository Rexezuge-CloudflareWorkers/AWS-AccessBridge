import { TaskRegistry } from '@rexezuge/runtime';
import { AuditLogCleanupTask } from './AuditLogCleanupTask';
import { BackgroundTaskRunPruningTask } from './BackgroundTaskRunPruningTask';
import { CostDataCollectionTask } from './CostDataCollectionTask';
import { CredentialCacheRefreshTask } from './CredentialCacheRefreshTask';
import { ResourceInventoryCollectionTask } from './ResourceInventoryCollectionTask';

interface RegistryEnv {
  ACCESS_BRIDGE_DB: D1Database;
}

/**
 * The cron registry. Phase 1 refreshes the credential cache; phase 2 prunes and, unless the collection Workflow owns
 * it, collects. Phases run in order; the tasks of one phase run in parallel and settle independently (kit contract).
 *
 * @param collections `false` when the `COLLECTION_WORKFLOW` binding runs the collection tasks instead.
 */
function createTaskRegistry(env: RegistryEnv, options: { collections?: boolean } = {}): TaskRegistry {
  const registry = new TaskRegistry()
    .register(1, new CredentialCacheRefreshTask())
    .register(2, new AuditLogCleanupTask(env.ACCESS_BRIDGE_DB))
    .register(2, new BackgroundTaskRunPruningTask(env.ACCESS_BRIDGE_DB));
  if (options.collections !== false) {
    registry.register(2, new CostDataCollectionTask()).register(2, new ResourceInventoryCollectionTask());
  }
  return registry;
}

export { createTaskRegistry };
