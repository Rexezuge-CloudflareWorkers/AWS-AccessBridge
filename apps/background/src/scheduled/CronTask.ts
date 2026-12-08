import { AbstractScheduledTask } from '@rexezuge/runtime';
import type { ScheduledTaskEnv, TaskRunRecorder } from '@rexezuge/runtime';
import { SubrequestCounter, UNMETERED_SUBREQUESTS } from '@rexezuge/shared';
import type { SubrequestMeter } from '@rexezuge/shared';
import { pruningRunRecorder } from './pruning';

/**
 * The environment every scheduled task receives.
 *
 * `D1Database` rather than the base's structural `DB?`, because this
 * repository's binding is named and `createRunRecorder` needs it to construct
 * the DAO. A wider type here would only push the same cast down one level.
 */
interface IEnv extends ScheduledTaskEnv {
  ACCESS_BRIDGE_DB: D1Database;
}

/**
 * Bind the kit's run-record port to this repository's table.
 *
 * The port rather than the DAO, because `@rexezuge/runtime` is the DI and
 * platform layer and has no D1 dependency — inverting the package graph to let a
 * task base know about a `background_task_runs` table is how seven copies in this
 * family each ended up importing a DAO into the base class.
 *
 * `applicationId` is accepted and ignored: this repository's run records are per
 * task type, and `ApplicationRunHandle` is not used yet. Dropping the field
 * silently would have left a caller believing it had scoped a run when it had not.
 */
abstract class CronTask<TEnv extends IEnv = IEnv> extends AbstractScheduledTask<TEnv> {
  private counter: SubrequestMeter = UNMETERED_SUBREQUESTS;

  /**
   * The invocation's subrequest counter.
   *
   * Passed to the DAOs a task constructs, because D1 counts its own statements
   * against the Workers per-invocation ceiling and a DAO that spends one without
   * telling anybody makes every number that budgets work wrong. It has **no
   * symptom** until the platform terminates the invocation — at which point the
   * rows are right and the suite is green.
   */
  protected get meter(): SubrequestMeter {
    return this.counter;
  }

  /**
   * Refuse work that cannot fit, naming what was refused.
   *
   * Declared here rather than delegating to the kit's `assertSubrequestBudget`
   * because that one speaks for "this request" and says "send fewer items at once",
   * neither of which is true of a cron sweep — the accounts stay due, so the
   * honest answer is which sweep ran out and how many it left.
   */
  protected assertSubrequestBudget(operations: number, what: string): void {
    // Read through `meter`, not the private field: a subclass can narrow the
    // meter for a unit of work, and the refusal must report the same budget the
    // DAOs it guards are charged against.
    if (operations > this.meter.remaining) {
      throw new Error(
        `${what} needs ${operations} database operations and this invocation has ${this.meter.remaining} left. The accounts stay due for the next cron.`,
      );
    }
  }

  /**
   * Bind the run recorder from the invocation's D1 binding. The kit hands `env`
   * to this Factory Method precisely so the `@final` `handle` need not be
   * overridden just to capture it.
   */
  protected override createRunRecorder(env: TEnv): TaskRunRecorder | null {
    return pruningRunRecorder(env.ACCESS_BRIDGE_DB);
  }

  /**
   * Reset the per-invocation subrequest counter before the run is recorded.
   *
   * The registry reuses task instances, so the counter has to start at zero on
   * every tick. This hook runs ahead of the kit's `@final` `handle` and outside
   * the run record: a throw here would be unrecorded, so resetting a counter is
   * all it does.
   */
  protected override beginInvocation(_env: TEnv): void {
    this.counter = new SubrequestCounter();
  }
}

export { CronTask };
export type { IEnv };
export { type TaskRunSummary } from '@rexezuge/runtime';
