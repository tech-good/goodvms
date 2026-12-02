import { describe, expect, test } from "vitest";
import { createBoss } from "@/worker";
import { QUEUES } from "@/worker/queues";
import { APP_URL } from "./env";

describe("HRD-2: the worker runs as the app role", () => {
  test("HRD-2: pg-boss sends and works jobs without schema rights", async () => {
    const boss = createBoss(APP_URL);
    const errors: Error[] = [];
    boss.on("error", (e) => errors.push(e));
    await boss.start();
    try {
      const done = new Promise<string>((resolve) => {
        void boss.work<{ n: number }>(QUEUES.heartbeat, async ([job]) => resolve(job!.id));
      });
      const id = await boss.send(QUEUES.heartbeat, { n: 1 });
      expect(await done).toBe(id);
      await boss.schedule(QUEUES.heartbeat, "*/5 * * * *");
      expect(errors).toEqual([]);
    } finally {
      await boss.stop({ graceful: false });
    }
  });
});
