import { describe, it, expect } from 'vitest';
import { createTaskRegistry } from '@aws-access-bridge/background/scheduled/TaskRegistry';
import { CredentialCacheRefreshTask } from '@aws-access-bridge/background/scheduled/CredentialCacheRefreshTask';
import { AuditLogCleanupTask } from '@aws-access-bridge/background/scheduled/AuditLogCleanupTask';
import { BackgroundTaskRunPruningTask } from '@aws-access-bridge/background/scheduled/BackgroundTaskRunPruningTask';
import { CostDataCollectionTask } from '@aws-access-bridge/background/scheduled/CostDataCollectionTask';
import { ResourceInventoryCollectionTask } from '@aws-access-bridge/background/scheduled/ResourceInventoryCollectionTask';

const env = { ACCESS_BRIDGE_DB: {} as D1Database };

describe('createTaskRegistry', () => {
  it('registers two phases', () => {
    expect(createTaskRegistry(env).phases()).toEqual([1, 2]);
  });

  it('runs only the credential cache refresh in phase 1', () => {
    const tasks = createTaskRegistry(env).tasksForPhase(1);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toBeInstanceOf(CredentialCacheRefreshTask);
  });

  it('runs cleanup, pruning, and collection tasks in phase 2', () => {
    const tasks = createTaskRegistry(env).tasksForPhase(2);
    expect(tasks).toHaveLength(4);
    expect(tasks[0]).toBeInstanceOf(AuditLogCleanupTask);
    expect(tasks[1]).toBeInstanceOf(BackgroundTaskRunPruningTask);
    expect(tasks[2]).toBeInstanceOf(CostDataCollectionTask);
    expect(tasks[3]).toBeInstanceOf(ResourceInventoryCollectionTask);
  });

  it('leaves the collection tasks to the Workflow when it owns them', () => {
    const tasks = createTaskRegistry(env, { collections: false }).tasksForPhase(2);
    expect(tasks).toHaveLength(2);
    expect(tasks.some((task) => task instanceof CostDataCollectionTask)).toBe(false);
  });

  it('creates fresh task instances per registry', () => {
    expect(createTaskRegistry(env).tasksForPhase(1)[0]).not.toBe(createTaskRegistry(env).tasksForPhase(1)[0]);
  });
});
