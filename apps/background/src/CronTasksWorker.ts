import { CronTasksDurableObject } from '@rexezuge/runtime';
import type { CronRunContext, TaskRegistry } from '@rexezuge/runtime';
import { createTaskRegistry } from '@aws-access-bridge/background/scheduled';
import { log } from '@aws-access-bridge/shared/utils/Logger';

/**
 * The cron Durable Object: the kit owns the `/run` contract, the in-flight guard with its 15-minute expiry and the
 * phase loop; this repo owns the tasks and the collection Workflow it starts.
 */
class CronTasksWorker extends CronTasksDurableObject<Env> {
  protected createRegistry(env: Env): TaskRegistry {
    return createTaskRegistry(env, { collections: env.COLLECTION_WORKFLOW === undefined });
  }

  /**
   * The collection pipeline runs as a Workflow instance of its own; it is started before the inline phases and a
   * failure to start it fails the run (kit contract), exactly as an uncaught `create` did before.
   */
  protected override async onRunStart(run: CronRunContext): Promise<void> {
    const workflow: Workflow | undefined = this.env.COLLECTION_WORKFLOW;
    if (!workflow) return;
    const instance = await workflow.create({ params: { cron: run.cron, scheduledTime: run.scheduledTime } });
    log.info('Started collection workflow instance', { id: instance.id });
  }
}

export { CronTasksWorker };
