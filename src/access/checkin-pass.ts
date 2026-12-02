import { getKeyRing } from "@/crypto/keys";
import { makePass, PASS_MS, readPass } from "@/domain/checkin";
import { COOKIES, readCookie, setCookie } from "./cookies";

// Plan 5.6: a visitor who scanned a current check-in code while signed out
// gets a pass for that display, so signing in can finish the check-in.
// Without one, a sign-in page carries no check-in.

export async function givePass(displayId: string) {
  await setCookie(COOKIES.checkinPass, makePass(getKeyRing().blindIndexKey, displayId), PASS_MS / 1000);
}

/** The display this visitor's pass is for, if they have a genuine, unexpired one. */
export async function passedDisplay(): Promise<string | null> {
  return readPass(getKeyRing().blindIndexKey, await readCookie(COOKIES.checkinPass));
}
