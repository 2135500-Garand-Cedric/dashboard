export function assistantDebugFilename({ key, createdAt }: { key: string; createdAt: string }) {
  const timestamp = new Date(createdAt).toISOString().replaceAll(":", "-");
  return `assistant-debug-${timestamp}-${key}.json`;
}

export function assistantDebugArchiveFilename(now = new Date()) {
  return `assistant-debug-${now.toISOString().replaceAll(":", "-")}.zip`;
}
