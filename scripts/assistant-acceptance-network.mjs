// Local acceptance only. Real-provider preload for a reviewed local run.
import net from "node:net";

const db = new URL(process.env.DATABASE_URL);
if (process.env.ASSISTANT_ACCEPTANCE_REAL !== "1" || process.env.WORK_MANAGEMENT_DISPOSABLE !== "1" ||
    db.hostname !== "work-db" || db.pathname !== "/work_test" ||
    process.env.ASSISTANT_MANUAL_MOCK !== "0" || process.env.RUN_ASSISTANT_STREAM_HTTP_TEST !== "0" ||
    process.env.NODE_OPTIONS?.includes("assistant-http-provider.mjs")) {
  throw new Error("Expected a disposable acceptance database and no HTTP fixture.");
}
const allowed = new Set(["localhost", "127.0.0.1", "::1", "work-db", "github.com", "api.github.com", "api.openai.com"]);
const originalConnect = net.Socket.prototype.connect;

net.Socket.prototype.connect = function (first, ...rest) {
  const [target, host] = Array.isArray(first) ? first : [first, ...rest];
  const hostname =
    typeof target === "object"
      ? target.host
      : typeof host === "string"
        ? host
        : undefined;
  const isUnixSocket =
    typeof target === "string" || (typeof target === "object" && target.path);
  if (!isUnixSocket && !allowed.has(hostname ?? "localhost"))
    throw new Error("External network access is disabled in this acceptance environment.");
  return originalConnect.call(this, first, ...rest);
};
