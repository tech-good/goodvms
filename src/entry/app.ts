// The app container's entry: the front guard, with Next.js behind it.
import { checkDemoMarkerAt } from "@/data/demo";
import { log } from "@/log";
import { main } from "@/server/start";

// DEMO-5: never serve a demo's database as a real installation.
const url = process.env.DATABASE_URL;
(url ? checkDemoMarkerAt(url) : Promise.resolve()).then(main, (error: unknown) => {
  log.error("Not starting", { error });
  process.exit(1);
});
