import { migrateDatabase } from "@/data/migrate";
import { OWNER_URL } from "./env";

// Once per run: migrations from empty (or from the previous run's state).
export default async function setup() {
  await migrateDatabase(OWNER_URL);
}
