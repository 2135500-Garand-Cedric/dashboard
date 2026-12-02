// Preloaded in ordinary test processes, including the HTTP test server and its
// children. Block transport even when secrets are present or code bypasses fetch.
import net from "node:net";

const allowed = new Set(["localhost", "127.0.0.1", "::1", "work-db"]);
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
    throw new Error("External network access is disabled in ordinary tests.");
  return originalConnect.call(this, first, ...rest);
};
