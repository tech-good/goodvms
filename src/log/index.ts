// A small structured logger that keeps personal data out of logs (ENC-7).
//
// - Fields whose names are personal-data columns are replaced by
//   "[redacted]", at any depth.
// - Errors are reduced to their name, code and message. Database errors'
//   `detail` and `where`, which can quote the values in a row, are dropped,
//   as are stack traces in production.

export const REDACTED = "[redacted]";

const personalFields = new Set(
  [
    "email",
    "fullName",
    "preferredName",
    "phone",
    "address",
    "dateOfBirth",
    "healthNotes",
    "availability",
    "notes",
    "name",
    "ip",
    "ipAddress",
    "userAgent",
    "device",
    "totpSecret",
    "password",
    "token",
    "code",
  ].map((f) => f.toLowerCase()),
);

type Level = "debug" | "info" | "warn" | "error";

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[nested]";
  if (value instanceof Error) return describeError(value);
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        personalFields.has(k.toLowerCase().replace(/_/g, "")) ? REDACTED : redact(v, depth + 1),
      ]),
    );
  }
  return value;
}

function describeError(error: Error) {
  const code = (error as { code?: unknown }).code;
  return {
    name: error.name,
    ...(typeof code === "string" ? { code } : {}),
    message: error.message,
    ...(process.env.NODE_ENV !== "production" && error.stack ? { stack: error.stack } : {}),
  };
}

function write(level: Level, message: string, fields?: Record<string, unknown>) {
  const line = JSON.stringify({ time: new Date().toISOString(), level, message, ...(redact(fields ?? {}) as object) });
  if (level === "error" || level === "warn") process.stderr.write(line + "\n");
  else process.stdout.write(line + "\n");
}

export const log = {
  debug: (message: string, fields?: Record<string, unknown>) => {
    if (process.env.LOG_LEVEL === "debug") write("debug", message, fields);
  },
  info: (message: string, fields?: Record<string, unknown>) => write("info", message, fields),
  warn: (message: string, fields?: Record<string, unknown>) => write("warn", message, fields),
  error: (message: string, fields?: Record<string, unknown>) => write("error", message, fields),
};
