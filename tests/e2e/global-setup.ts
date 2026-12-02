import { owner, reset } from "../integration/env";

// A clean database for each run. The app and worker connect on their own.
export default async function globalSetup() {
  await reset();
  await owner.pool.end();
}
