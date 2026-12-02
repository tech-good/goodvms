import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import type { Caller } from "@/access/roles";

let current: Caller = { kind: "anonymous" };
vi.mock("@/access/caller", () => ({ getCaller: async () => current }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const { defineAction, definePage, definePublic, defineRoute } = await import("@/access/define");
const { may, requirePermission } = await import("@/access/policies");

const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) };
const staff = (steppedUpAt = new Date()): Caller => ({ kind: "person", personId: "p1", role: "staff", steppedUpAt });
const volunteer: Caller = { kind: "person", personId: "v1", role: "volunteer", steppedUpAt: new Date() };

beforeEach(() => {
  current = { kind: "anonymous" };
});

describe("ACC-1: routes and actions are closed unless opened on purpose", () => {
  const page = definePage({ roles: ["admin", "staff"] }, () => "team page");

  test("ACC-1: a gated page answers not found to anonymous callers and the wrong role", async () => {
    await expect(page(props)).rejects.toThrow("NEXT_NOT_FOUND");
    current = volunteer;
    await expect(page(props)).rejects.toThrow("NEXT_NOT_FOUND");
  });

  test("ACC-1: a gated page renders for its roles", async () => {
    current = staff();
    await expect(page(props)).resolves.toBe("team page");
  });

  test("ACC-1: a public page renders for anyone", async () => {
    await expect(definePublic(() => "portal")(props)).resolves.toBe("portal");
  });

  test("ACC-1: a gated route answers 404 to the wrong caller", async () => {
    const route = defineRoute({ roles: ["admin"] }, () => new Response("secret"));
    current = staff();
    const res = await route(new Request("https://x.example/api/x"), { params: Promise.resolve({}) });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found\n");
  });

  test("ACC-1: a gated action refuses before running, and validates its input", async () => {
    const body = vi.fn(async (input: { name: string }) => input.name);
    const action = defineAction({ roles: ["staff"], input: z.object({ name: z.string().max(5) }) }, body);
    await expect(action({ name: "a" })).rejects.toThrow("permission");
    expect(body).not.toHaveBeenCalled();
    current = staff();
    await expect(action({ name: "toolong" })).rejects.toThrow();
    await expect(action({ name: "ok" })).resolves.toBe("ok");
  });

  test("SESS-2: an action marked for step-up needs a code from the last 15 minutes", async () => {
    const action = defineAction({ roles: ["staff"], stepUp: true, input: z.object({}) }, async () => "done");
    current = staff(new Date(Date.now() - 16 * 60 * 1000));
    await expect(action({})).rejects.toThrow("one-time code");
    current = staff(new Date(Date.now() - 60 * 1000));
    await expect(action({})).resolves.toBe("done");
  });
});

describe("ACC-2: the data access layer checks permissions itself", () => {
  test("ACC-2: policies admit only their roles; the system may act for the installation", () => {
    expect(may(staff(), "people.read")).toBe(true);
    expect(may(staff(), "people.create")).toBe(false);
    expect(may(volunteer, "people.read")).toBe(false);
    expect(may({ kind: "anonymous" }, "people.read")).toBe(false);
    expect(may({ kind: "system", job: "test" }, "people.erase")).toBe(true);
    expect(() => requirePermission(volunteer, "people.erase")).toThrow("permission");
  });
});
