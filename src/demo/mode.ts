// DEMO-1 to DEMO-4: a demo installation runs with VMS_DEMO=1. That turns
// on its labels, and limits its email to the bundled test inbox. The
// database marker that goes with it is checked in src/data/demo.ts.

export const isDemo = (env: Record<string, string | undefined> = process.env) => env.VMS_DEMO === "1";

/** DEMO-3: the only mail servers a demo may use: its Mailpit, or one on this machine for tests. */
export const DEMO_MAIL_HOSTS = ["mailpit", "localhost", "127.0.0.1", "::1"];

/** DEMO-4: "Demo" in the organisation's name, whatever a setting says. */
export function demoName(name: string, env: Record<string, string | undefined> = process.env): string {
  if (!isDemo(env) || /\bdemo\b/i.test(name)) return name;
  return name ? `${name} (Demo)` : "Demo";
}

/** DEMO-4: "DEMO" at the start of every download's name. */
export const demoFile = (filename: string, env: Record<string, string | undefined> = process.env) => (isDemo(env) ? `DEMO-${filename}` : filename);

/** DEMO-4: a JSON download's first line says it's demo data. */
export function demoJson<T extends object>(data: T, env: Record<string, string | undefined> = process.env): T | ({ demo: string } & T) {
  return isDemo(env) ? { demo: "DEMO: made-up data from a demo of GoodVMS.", ...data } : data;
}
