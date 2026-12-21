// Switch only the web service in the prepared, disposable acceptance stack.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { assistantEvaluationFingerprint } from "../src/lib/assistant/evaluation-fingerprint.mjs";

const [mode, authorization, reviewed, ...extra] = process.argv.slice(2);
const real = mode === "real";
const check = mode === "check";
if (extra.length || !(real ? authorization === "--authorize-paid" && reviewed :
  ["mock", "status", "check"].includes(mode) && !authorization)) {
  throw new Error("Use check, status, mock, or real --authorize-paid <reviewed-fingerprint>.");
}
const dir = "dev/acceptance";
Object.assign(process.env, {
  ASSISTANT_MODEL_PROFILES: "luna-56,terra", ASSISTANT_SEARCH_ENABLED: "true",
  ASSISTANT_SEMANTIC_ENABLED: "false", ASSISTANT_EMBEDDING_SOURCES: "",
});
const fingerprint = assistantEvaluationFingerprint();
if (fingerprint !== assistantEvaluationFingerprint(dir + "/app")) throw new Error("Stale acceptance snapshot.");
console.log("Acceptance fingerprint", fingerprint);
const base = ["compose", "--project-name", "dashboard-acceptance16", "--env-file", ".env", "-f", dir + "/compose.yml"];
if (mode === "status") {
  execFileSync("docker", [...base, "exec", "-T", "web", "node", "-e", `
    const env = require("fs").readFileSync("/proc/1/environ", "utf8").split("\\0");
    const mock = env.some(v => v.startsWith("NODE_OPTIONS=") && v.includes("assistant-http-provider.mjs"));
    console.log("Provider:", mock ? "mock" : env.includes("ASSISTANT_ACCEPTANCE_REAL=1") ? "OpenAI (paid)" : "unrecognized");
    console.log("Running fingerprint matches:", env.includes("ASSISTANT_EVALUATION_FINGERPRINT=${fingerprint}"));
  `], { stdio: "inherit" });
} else {
  if (real || check) {
    if (real && reviewed !== fingerprint) throw new Error("Reviewed fingerprint does not match.");
    const key = check ? "synthetic" : (process.env.ASSISTANT_MANUAL_OPENAI_API_KEY ?? parseEnv(readFileSync(".env", "utf8")).OPENAI_API_KEY)?.trim();
    if (!key || /fixture|placeholder/i.test(key)) throw new Error("Configure a development OpenAI key.");
    process.env.ASSISTANT_ACCEPTANCE_KEY = key;
    process.env.ASSISTANT_ACCEPTANCE_REVIEWED = check ? fingerprint : reviewed;
    base.push("-f", "scripts/assistant-acceptance-real.yml");
  }
  if (check) {
    // Validate the fully merged service without starting it or displaying credentials.
    const config = spawnSync("docker", [...base, "config", "--format", "json"], { timeout: 15000, encoding: "utf8" });
    if (config.status !== 0) throw new Error("Acceptance Compose validation failed.");
    const web = JSON.parse(config.stdout).services.web;
    const env = web.environment;
    if (env.OPENAI_API_KEY !== "synthetic" || env.NODE_OPTIONS !== "--import=/app/acceptance-network.mjs" ||
        env.ASSISTANT_MANUAL_MOCK !== "0" || env.RUN_ASSISTANT_STREAM_HTTP_TEST !== "0" ||
        env.ASSISTANT_EVALUATION_FINGERPRINT !== fingerprint || web.command.includes("start-local.sh")) {
      throw new Error("Unsafe provider overlay.");
    }
    console.log("Paid-mode configuration verified with a synthetic key. No services started.");
    process.exit(0);
  }
  execFileSync("docker", [...base, "up", "-d", "--no-deps", "--force-recreate", "web"],
    { stdio: "inherit" });
  console.log(real ? "OpenAI enabled. Sending messages may incur charges." : "Mock enabled.");
}
