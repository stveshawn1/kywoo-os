import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_BASE = process.env.KYWOO_API_BASE || "http://localhost:3001";
const WORKSPACE_ROOT =
  process.env.KYWOO_WORKSPACE_ROOT || path.resolve(__dirname, "..");

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, options);
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`${options.method || "GET"} ${path} failed: ${response.status} ${text}`);
  }
  return response;
}

async function json(path, options = {}) {
  const response = await request(path, options);
  return response.json();
}

async function collectSse(taskId) {
  const response = await request(`/api/agent-tasks/${taskId}/stream`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const events = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";

    for (const part of parts) {
      const line = part
        .split("\n")
        .find((candidate) => candidate.startsWith("data: "));
      if (!line) continue;
      const payload = JSON.parse(line.slice(6));
      events.push(payload);
      if (payload.type === "completed" || payload.type === "failed") {
        return events;
      }
    }
  }

  return events;
}

async function runAgentToDocument(agentKind, marker) {
  const workspace = await json("/api/workspaces", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      rootPath: WORKSPACE_ROOT,
      agentKind,
    }),
  });

  const document = await json("/api/files", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: `${agentKind}-smoke-test`,
      content: "",
    }),
  });

  const prompt =
    agentKind === "codex"
      ? `Reply with exactly: ${marker}`
      : `Reply with exactly: ${marker}`;

  const task = await json("/api/agent-tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      agentKind,
      workspaceId: workspace.id,
      prompt,
      targetDocumentId: document.id,
    }),
  });

  const events = await collectSse(task.id);
  const finalDocument = await json(`/api/files/${encodeURIComponent(document.filename)}`);

  if (!finalDocument.content.includes(marker)) {
    throw new Error(`${agentKind} output was not written into the document`);
  }

  return { workspace, document: finalDocument, task, events };
}

async function main() {
  console.log(`Using API base ${API_BASE}`);

  const health = await json("/health");
  console.log("health", health.status);

  const discovery = await json("/api/agents/discover");
  console.log("agents", discovery.agents);

  const availableKinds = discovery.agents
    .filter((agent) => agent.available)
    .map((agent) => agent.kind);

  if (!availableKinds.includes("codex")) {
    throw new Error("codex is not available");
  }
  if (!availableKinds.includes("claude_code")) {
    throw new Error("claude_code is not available");
  }

  const codex = await runAgentToDocument("codex", "MVP_CODEX_OK");
  console.log("codex task completed", codex.task.id);

  const claude = await runAgentToDocument("claude_code", "MVP_CLAUDE_OK");
  console.log("claude task completed", claude.task.id);

  console.log("Smoke test passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
