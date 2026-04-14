"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { AgentSyncPanel } from "./settings/agent-sync-panel";
import { AutoContextPanel } from "./settings/auto-context-panel";

// ─── API Base ───────────────────────────────────────────────

function getApiBase(): string {
  if (typeof window === "undefined") return "http://localhost:3001";
  const origin = window.location.origin;
  if (origin.includes(":3000")) return "http://localhost:3001";
  return origin;
}

// ─── Types ──────────────────────────────────────────────────

interface AgentDef {
  id: string;
  name: string;
  kind: string;
  model: string | null;
  system_prompt: string | null;
  tools_json: string | null;
  max_turns: number;
  permission_mode: string;
  created_at: string;
  updated_at: string;
}

interface AgentSession {
  id: string;
  agentId: string;
  status: string;
  prompt: string;
  rootPath: string | null;
  triggeredBy: string;
  sdkSessionId: string | null;
  costUsd: number | null;
  numTurns: number | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface SessionEvent {
  id: number;
  session_id: string;
  event_type: string;
  payload_json: string;
  created_at: string;
}

interface ContractRow {
  id: string;
  name: string;
  description: string;
  enabled: number;
  trigger_type: string;
  trigger_config: string;
  action_prompt: string;
  action_config: string;
  cooldown: number;
  max_executions: number | null;
  execution_count: number;
  skip_count: number;
  last_triggered_at: string | null;
  next_run_at: string | null;
  created_at: string;
  updated_at: string;
}

interface Execution {
  id: string;
  contract_id: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  error: string | null;
}

interface FeedEvent {
  id: string;
  content: string;
  tags: string;
  significance: number;
  timestamp: string;
}

interface TraceRow {
  id: string;
  method: string;
  path: string;
  response_status: number;
  duration_ms: number;
  timestamp: string;
}

type TopTab = "automation" | "activity" | "settings";

// ─── Shared UI ──────────────────────────────────────────────

function StatusDot({ status }: { status: "ok" | "active" | "error" | "off" }) {
  const colors = { ok: "#22c55e", active: "#f59e0b", error: "#ef4444", off: "#a1a1aa" };
  return <span className="w-2 h-2 rounded-full shrink-0" style={{ background: colors[status] }} />;
}

function SectionHeader({ title, count, action }: { title: string; count?: number; action?: React.ReactNode }) {
  return (
    <div className="px-4 py-2.5 flex items-center justify-between" style={{ borderBottom: "1px solid var(--glass-border)" }}>
      <span className="text-[10px] font-bold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
        {title} {count !== undefined && `(${count})`}
      </span>
      {action}
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div className="px-4 py-8 text-center text-[12px]" style={{ color: "var(--text-faint)" }}>{text}</div>;
}

// ─── Main Component ─────────────────────────────────────────

interface ControlPanelProps {
  isVisible: boolean;
  onToggle: () => void;
}

export function ControlPanel({ isVisible, onToggle }: ControlPanelProps) {
  const [activeTab, setActiveTab] = React.useState<TopTab>("automation");
  const base = React.useMemo(() => getApiBase(), []);

  // Automation tab data
  const [agents, setAgents] = React.useState<AgentDef[]>([]);
  const [sessions, setSessions] = React.useState<AgentSession[]>([]);
  const [contracts, setContracts] = React.useState<ContractRow[]>([]);
  const [executions, setExecutions] = React.useState<Execution[]>([]);

  // Activity tab data
  const [feedEvents, setFeedEvents] = React.useState<FeedEvent[]>([]);
  const [traces, setTraces] = React.useState<TraceRow[]>([]);

  // Load data
  React.useEffect(() => {
    if (!isVisible) return;
    const load = async () => {
      try {
        if (activeTab === "automation") {
          const [aRes, sRes, cRes, eRes] = await Promise.all([
            fetch(`${base}/api/agent-defs`),
            fetch(`${base}/api/agent-sessions?limit=20`),
            fetch(`${base}/api/stigmergy/contracts`),
            fetch(`${base}/api/stigmergy/executions?limit=20`),
          ]);
          setAgents((await aRes.json()).agents || []);
          setSessions((await sRes.json()).sessions || []);
          setContracts((await cRes.json()).contracts || []);
          setExecutions((await eRes.json()).executions || []);
        } else if (activeTab === "activity") {
          const [fRes, tRes] = await Promise.all([
            fetch(`${base}/api/feed/events?limit=50`),
            fetch(`${base}/api/feed/traces?limit=50`),
          ]);
          setFeedEvents((await fRes.json()).events || []);
          setTraces((await tRes.json()).traces || []);
        }
      } catch { /* API may not be available */ }
    };
    load();
    const interval = setInterval(load, 10_000);
    return () => clearInterval(interval);
  }, [isVisible, activeTab, base]);

  // SSE for real-time feed events
  React.useEffect(() => {
    if (!isVisible || activeTab !== "activity") return;
    const es = new EventSource(`${base}/api/feed/subscribe`);
    es.addEventListener("events", (e) => {
      try {
        const newEvents = JSON.parse(e.data);
        if (Array.isArray(newEvents)) setFeedEvents((prev) => [...newEvents, ...prev].slice(0, 100));
      } catch { /* */ }
    });
    return () => es.close();
  }, [isVisible, activeTab, base]);

  if (!isVisible) return null;

  const refreshAutomation = () => setActiveTab("automation");

  const TABS: { id: TopTab; label: string }[] = [
    { id: "automation", label: "Automation" },
    { id: "activity", label: "Activity" },
    { id: "settings", label: "Settings" },
  ];

  return (
    <>
      <div className="fixed inset-0 z-[59]" onClick={onToggle} />
      <div
        className="fixed z-[60] flex flex-col"
        style={{
          bottom: 0, right: 0, left: "380px", top: "25%",
          background: "var(--sidebar-bg)",
          backdropFilter: "blur(40px) saturate(180%)",
          WebkitBackdropFilter: "blur(40px) saturate(180%)",
          borderTop: "1px solid var(--glass-border)",
          borderLeft: "1px solid var(--glass-border)",
          borderTopLeftRadius: 16,
          boxShadow: "0 -8px 40px rgba(0,0,0,0.12), 0 -2px 10px rgba(0,0,0,0.06)",
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2.5 shrink-0" style={{ borderBottom: "1px solid var(--glass-border)" }}>
          <div className="flex items-center gap-3">
            <span className="text-[11px] font-bold tracking-wider uppercase" style={{ color: "var(--amber-600)" }}>
              Control Panel
            </span>
            <div className="flex items-center gap-0.5 rounded-lg p-0.5" style={{ background: "var(--glass-bg)" }}>
              {TABS.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn("px-3 py-1 text-[10px] font-semibold rounded-md transition-all")}
                  style={{
                    background: activeTab === tab.id ? "var(--amber-600)" : "transparent",
                    color: activeTab === tab.id ? "white" : "var(--text-muted)",
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <button onClick={onToggle} className="p-1.5 rounded-md transition-colors hover:opacity-70" style={{ color: "var(--text-faint)" }} title="Close">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto scrollbar-thin">
          {activeTab === "automation" && (
            <AutomationTab agents={agents} sessions={sessions} contracts={contracts} executions={executions} base={base} onRefresh={refreshAutomation} />
          )}
          {activeTab === "activity" && (
            <ActivityTab feedEvents={feedEvents} traces={traces} />
          )}
          {activeTab === "settings" && (
            <SettingsTab />
          )}
        </div>
      </div>
    </>
  );
}

// ═══════════════════════════════════════════════════════════════
// AUTOMATION TAB
// ═══════════════════════════════════════════════════════════════

function AutomationTab({ agents, sessions, contracts, executions, base, onRefresh }: {
  agents: AgentDef[];
  sessions: AgentSession[];
  contracts: ContractRow[];
  executions: Execution[];
  base: string;
  onRefresh: () => void;
}) {
  return (
    <div>
      <AgentsSection agents={agents} base={base} onRefresh={onRefresh} />
      <ContractsSection contracts={contracts} executions={executions} base={base} onRefresh={onRefresh} />
      <SessionsSection sessions={sessions} agents={agents} base={base} />
    </div>
  );
}

// ─── Agents Section ─────────────────────────────────────────

function AgentsSection({ agents, base, onRefresh }: { agents: AgentDef[]; base: string; onRefresh: () => void }) {
  const [showCreate, setShowCreate] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);

  return (
    <div style={{ borderBottom: "2px solid var(--glass-border)" }}>
      <SectionHeader
        title="Agents"
        count={agents.length}
        action={
          <button
            onClick={() => setShowCreate(!showCreate)}
            className="text-[11px] font-semibold px-3 py-1 rounded-md"
            style={{ background: showCreate ? "var(--glass-bg)" : "var(--amber-600)", color: showCreate ? "var(--text-muted)" : "white" }}
          >
            {showCreate ? "取消" : "+ New"}
          </button>
        }
      />
      {showCreate && <AgentForm base={base} onDone={() => { setShowCreate(false); onRefresh(); }} />}
      {agents.map((a) => (
        <AgentCard
          key={a.id}
          agent={a}
          base={base}
          isEditing={editingId === a.id}
          onToggleEdit={() => setEditingId(editingId === a.id ? null : a.id)}
          onRefresh={onRefresh}
        />
      ))}
    </div>
  );
}

function AgentCard({ agent, base, isEditing, onToggleEdit, onRefresh }: {
  agent: AgentDef; base: string; isEditing: boolean; onToggleEdit: () => void; onRefresh: () => void;
}) {
  const tools = agent.tools_json ? JSON.parse(agent.tools_json) as string[] : [];
  const isInternal = agent.kind === "internal";

  return (
    <div className="border-b" style={{ borderColor: "var(--glass-border)" }}>
      <div className="px-4 py-2.5 flex items-center gap-2.5">
        <StatusDot status={isInternal ? "off" : "ok"} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold truncate" style={{ color: "var(--text-heading)" }}>{agent.name}</span>
            <span className="text-[9px] px-1.5 py-0.5 rounded shrink-0" style={{ background: "var(--glass-bg)", color: "var(--text-faint)", border: "1px solid var(--glass-border)" }}>
              {agent.model || "default"}
            </span>
          </div>
          <div className="text-[11px] mt-0.5 flex items-center gap-2" style={{ color: "var(--text-muted)" }}>
            <span>{agent.kind}</span>
            {tools.length > 0 && <span>· {tools.length} tools</span>}
            <span>· {agent.max_turns} turns</span>
          </div>
        </div>
        <button
          onClick={onToggleEdit}
          className="text-[11px] px-2 py-1 rounded-md"
          style={{ background: isEditing ? "var(--amber-600)" : "var(--glass-bg)", color: isEditing ? "white" : "var(--text-muted)", border: "1px solid var(--glass-border)" }}
        >
          {isEditing ? "关闭" : "编辑"}
        </button>
      </div>
      {isEditing && <AgentForm agent={agent} base={base} onDone={() => { onToggleEdit(); onRefresh(); }} />}
    </div>
  );
}

function AgentForm({ agent, base, onDone }: { agent?: AgentDef; base: string; onDone: () => void }) {
  const [form, setForm] = React.useState({
    name: agent?.name || "",
    kind: agent?.kind || "claude-code",
    model: agent?.model || "claude-sonnet-4-6",
    systemPrompt: agent?.system_prompt || "",
    tools: agent?.tools_json || "[]",
    maxTurns: String(agent?.max_turns || 50),
  });
  const [saving, setSaving] = React.useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      let toolsArr: string[] = [];
      try { toolsArr = JSON.parse(form.tools); } catch { /* */ }
      const body = { name: form.name, kind: form.kind, model: form.model, systemPrompt: form.systemPrompt || undefined, tools: toolsArr, maxTurns: Number(form.maxTurns) || 50 };

      if (agent) {
        await fetch(`${base}/api/agent-defs/${agent.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      } else {
        await fetch(`${base}/api/agent-defs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      }
      onDone();
    } finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if (!agent || !confirm(`删除 Agent「${agent.name}」？`)) return;
    await fetch(`${base}/api/agent-defs/${agent.id}`, { method: "DELETE" });
    onDone();
  };

  return (
    <div className="px-4 pb-3 space-y-2" style={{ background: "var(--glass-bg)" }}>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>Name</span>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full mt-0.5 px-2.5 py-1.5 text-[12px] rounded-md bg-transparent focus:outline-none" style={{ border: "1px solid var(--glass-border)", color: "var(--text-body)" }} />
        </label>
        <label className="block">
          <span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>Model</span>
          <input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} className="w-full mt-0.5 px-2.5 py-1.5 text-[12px] rounded-md bg-transparent focus:outline-none font-mono" style={{ border: "1px solid var(--glass-border)", color: "var(--text-body)" }} />
        </label>
      </div>
      <label className="block">
        <span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>System Prompt</span>
        <textarea value={form.systemPrompt} onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })} rows={3} placeholder="Agent 的角色描述和行为指引..." className="w-full mt-0.5 px-2.5 py-1.5 text-[12px] rounded-md bg-transparent focus:outline-none resize-none" style={{ border: "1px solid var(--glass-border)", color: "var(--text-body)" }} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>Tools (JSON array)</span>
          <input value={form.tools} onChange={(e) => setForm({ ...form, tools: e.target.value })} className="w-full mt-0.5 px-2.5 py-1.5 text-[12px] rounded-md bg-transparent focus:outline-none font-mono" style={{ border: "1px solid var(--glass-border)", color: "var(--text-body)" }} />
        </label>
        <label className="block">
          <span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>Max Turns</span>
          <input value={form.maxTurns} onChange={(e) => setForm({ ...form, maxTurns: e.target.value })} className="w-full mt-0.5 px-2.5 py-1.5 text-[12px] rounded-md bg-transparent focus:outline-none font-mono" style={{ border: "1px solid var(--glass-border)", color: "var(--text-body)" }} />
        </label>
      </div>
      <div className="flex gap-2 pt-1">
        <button onClick={handleSave} disabled={saving || !form.name} className="flex-1 py-2 text-[12px] font-medium rounded-md disabled:opacity-40" style={{ background: "var(--amber-600)", color: "white" }}>
          {saving ? "保存中..." : agent ? "保存修改" : "创建 Agent"}
        </button>
        {agent && agent.kind !== "internal" && (
          <button onClick={handleDelete} className="py-2 px-3 text-[12px] font-medium rounded-md" style={{ background: "var(--glass-bg)", color: "var(--error)", border: "1px solid var(--glass-border)" }}>
            删除
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Contracts Section (reuses existing logic) ──────────────

function formatCooldown(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}min`;
  return `${(seconds / 3600).toFixed(1)}h`;
}

function cooldownRemaining(contract: ContractRow): number {
  if (contract.cooldown <= 0 || !contract.last_triggered_at) return 0;
  const elapsed = (Date.now() - new Date(contract.last_triggered_at).getTime()) / 1000;
  return Math.max(0, contract.cooldown - elapsed);
}

function ContractsSection({ contracts, executions, base, onRefresh }: {
  contracts: ContractRow[]; executions: Execution[]; base: string; onRefresh: () => void;
}) {
  const [showCreate, setShowCreate] = React.useState(false);
  const [aiDescription, setAiDescription] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const handleCreateAI = async () => {
    if (!aiDescription.trim()) return;
    setCreating(true);
    try {
      const res = await fetch(`${base}/api/stigmergy/contracts/generate`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: aiDescription }),
      });
      if (res.ok) { setShowCreate(false); setAiDescription(""); onRefresh(); }
      else { const err = await res.json(); alert(`Failed: ${err.error}`); }
    } finally { setCreating(false); }
  };

  return (
    <div style={{ borderBottom: "2px solid var(--glass-border)" }}>
      <SectionHeader
        title="Contracts"
        count={contracts.length}
        action={
          <button
            onClick={() => setShowCreate(!showCreate)}
            className="text-[11px] font-semibold px-3 py-1 rounded-md"
            style={{ background: showCreate ? "var(--glass-bg)" : "var(--amber-600)", color: showCreate ? "var(--text-muted)" : "white" }}
          >
            {showCreate ? "取消" : "+ New"}
          </button>
        }
      />
      {showCreate && (
        <div className="px-4 py-3 space-y-2" style={{ background: "var(--glass-bg)", borderBottom: "1px solid var(--glass-border)" }}>
          <textarea
            value={aiDescription}
            onChange={(e) => setAiDescription(e.target.value)}
            placeholder={"描述你想要的自动化，比如：\n当我在浏览社交媒体相关内容时，自动总结并提议发帖"}
            rows={3}
            className="w-full px-2.5 py-2 text-[12px] rounded-md bg-transparent focus:outline-none resize-none"
            style={{ border: "1px solid var(--glass-border)", color: "var(--text-body)" }}
          />
          <button onClick={handleCreateAI} disabled={creating || !aiDescription.trim()} className="w-full py-2 text-[12px] font-medium rounded-md disabled:opacity-40" style={{ background: "var(--amber-600)", color: "white" }}>
            {creating ? "AI 生成中..." : "✨ AI 生成 Contract"}
          </button>
        </div>
      )}
      {contracts.length === 0 ? (
        <EmptyState text="暂无 Contract" />
      ) : (
        contracts.map((c) => (
          <ContractCard key={c.id} contract={c} executions={executions.filter((e) => e.contract_id === c.id)} base={base} onRefresh={onRefresh} />
        ))
      )}
    </div>
  );
}

function ContractCard({ contract, executions, base, onRefresh }: {
  contract: ContractRow; executions: Execution[]; base: string; onRefresh: () => void;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [editForm, setEditForm] = React.useState({
    description: contract.description,
    actionPrompt: contract.action_prompt,
    triggerConfig: contract.trigger_config,
    cooldown: String(contract.cooldown),
  });
  const [saving, setSaving] = React.useState(false);
  const [runStatus, setRunStatus] = React.useState<"idle" | "running" | "cooldown">("idle");

  const remaining = cooldownRemaining(contract);
  const inCooldown = remaining > 0;

  const handleRun = async () => {
    setRunStatus("running");
    const res = await fetch(`${base}/api/stigmergy/contracts/${contract.id}/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
    if (res.status === 429) { setRunStatus("cooldown"); setTimeout(() => setRunStatus("idle"), 2000); }
    else { setTimeout(() => { setRunStatus("idle"); onRefresh(); }, 1000); }
  };

  const handleToggle = async () => {
    await fetch(`${base}/api/stigmergy/contracts/${contract.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !contract.enabled }) });
    onRefresh();
  };

  const handleDelete = async () => {
    if (!confirm(`删除 contract「${contract.name}」？`)) return;
    await fetch(`${base}/api/stigmergy/contracts/${contract.id}`, { method: "DELETE" });
    onRefresh();
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      let triggerConfig;
      try { triggerConfig = JSON.parse(editForm.triggerConfig); } catch { triggerConfig = editForm.triggerConfig; }
      await fetch(`${base}/api/stigmergy/contracts/${contract.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: editForm.description, actionPrompt: editForm.actionPrompt, triggerConfig, cooldown: Number(editForm.cooldown) || 0 }),
      });
      setEditing(false); onRefresh();
    } finally { setSaving(false); }
  };

  return (
    <div className="border-b" style={{ borderColor: "var(--glass-border)" }}>
      <div className="px-4 py-2.5 flex items-center gap-2.5 cursor-pointer hover:bg-black/[0.02] transition-colors" onClick={() => setExpanded(!expanded)}>
        <StatusDot status={contract.enabled ? "ok" : "off"} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold truncate" style={{ color: "var(--text-heading)" }}>{contract.name}</span>
            <span className="text-[9px] px-1.5 py-0.5 rounded shrink-0" style={{ background: "var(--glass-bg)", color: "var(--amber-600)", border: "1px solid var(--glass-border)" }}>{contract.trigger_type}</span>
          </div>
          <div className="text-[11px] mt-0.5 truncate" style={{ color: "var(--text-muted)" }}>{contract.description || contract.action_prompt.slice(0, 80) + "..."}</div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {inCooldown && <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ background: "rgba(234,179,8,0.1)", color: "var(--amber-600)" }}>CD {formatCooldown(Math.round(remaining))}</span>}
          <span className="text-[10px]" style={{ color: "var(--text-faint)" }}>×{contract.execution_count}</span>
          <svg className={`w-3.5 h-3.5 transition-transform ${expanded ? "rotate-90" : ""}`} style={{ color: "var(--text-muted)" }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
        </div>
      </div>

      {expanded && (
        <div className="px-4 pb-3 space-y-2.5">
          <div className="flex gap-2">
            <button onClick={(e) => { e.stopPropagation(); handleToggle(); }} className="flex-1 py-1.5 text-[11px] font-medium rounded-md" style={{ background: contract.enabled ? "var(--glass-bg)" : "var(--amber-600)", color: contract.enabled ? "var(--text-body)" : "white", border: "1px solid var(--glass-border)" }}>
              {contract.enabled ? "⏸ 暂停" : "▶ 启用"}
            </button>
            <button onClick={(e) => { e.stopPropagation(); handleRun(); }} disabled={runStatus === "running"} className="flex-1 py-1.5 text-[11px] font-medium rounded-md disabled:opacity-50" style={{ background: "var(--amber-600)", color: "white" }}>
              {runStatus === "running" ? "执行中..." : "▶ 执行"}
            </button>
            <button onClick={(e) => { e.stopPropagation(); setEditing(!editing); }} className="py-1.5 px-3 text-[11px] font-medium rounded-md" style={{ background: editing ? "var(--amber-600)" : "var(--glass-bg)", color: editing ? "white" : "var(--text-body)", border: "1px solid var(--glass-border)" }}>
              {editing ? "取消" : "编辑"}
            </button>
            <button onClick={(e) => { e.stopPropagation(); handleDelete(); }} className="py-1.5 px-2 text-[11px] rounded-md" style={{ color: "var(--error)" }}>🗑</button>
          </div>

          {editing ? (
            <div className="space-y-2 p-3 rounded-lg" style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}>
              <label className="block"><span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>描述</span>
                <input value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} className="w-full mt-0.5 px-2.5 py-1.5 text-[12px] rounded-md bg-transparent focus:outline-none" style={{ border: "1px solid var(--glass-border)", color: "var(--text-body)" }} />
              </label>
              <label className="block"><span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>Trigger Config</span>
                <textarea value={editForm.triggerConfig} onChange={(e) => setEditForm({ ...editForm, triggerConfig: e.target.value })} rows={2} className="w-full mt-0.5 px-2.5 py-1.5 text-[12px] rounded-md bg-transparent focus:outline-none resize-none font-mono" style={{ border: "1px solid var(--glass-border)", color: "var(--text-body)" }} />
              </label>
              <label className="block"><span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>Action Prompt</span>
                <textarea value={editForm.actionPrompt} onChange={(e) => setEditForm({ ...editForm, actionPrompt: e.target.value })} rows={3} className="w-full mt-0.5 px-2.5 py-1.5 text-[12px] rounded-md bg-transparent focus:outline-none resize-none" style={{ border: "1px solid var(--glass-border)", color: "var(--text-body)" }} />
              </label>
              <button onClick={handleSave} disabled={saving} className="w-full py-2 text-[12px] font-medium rounded-md disabled:opacity-50" style={{ background: "var(--amber-600)", color: "white" }}>
                {saving ? "保存中..." : "保存"}
              </button>
            </div>
          ) : (
            <div className="space-y-1.5 p-3 rounded-lg text-[11px]" style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}>
              <div><span className="font-medium" style={{ color: "var(--text-muted)" }}>Trigger: </span><span className="font-mono" style={{ color: "var(--text-body)" }}>{contract.trigger_config}</span></div>
              <div><span className="font-medium" style={{ color: "var(--text-muted)" }}>Prompt: </span><span style={{ color: "var(--text-body)" }}>{contract.action_prompt.slice(0, 200)}{contract.action_prompt.length > 200 ? "..." : ""}</span></div>
              <div className="flex gap-4 text-[10px]" style={{ color: "var(--text-faint)" }}>
                <span>Cooldown: {formatCooldown(contract.cooldown)}</span>
                <span>Last: {contract.last_triggered_at?.slice(11, 19) || "never"}</span>
              </div>
            </div>
          )}

          {executions.length > 0 && (
            <div>
              <span className="text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>执行历史 ({executions.length})</span>
              <div className="mt-1 space-y-1">
                {executions.slice(0, 5).map((ex) => (
                  <div key={ex.id} className="flex items-center gap-2 py-1 px-2 rounded" style={{ background: "var(--glass-bg)" }}>
                    <StatusDot status={ex.status === "completed" ? "ok" : ex.status === "running" ? "active" : "error"} />
                    <span className="text-[11px]" style={{ color: "var(--text-body)" }}>{ex.started_at.slice(11, 19)}</span>
                    {ex.completed_at && <span className="text-[10px]" style={{ color: "var(--text-faint)" }}>({Math.round((new Date(ex.completed_at).getTime() - new Date(ex.started_at).getTime()) / 1000)}s)</span>}
                    <span className="ml-auto text-[10px] font-medium" style={{ color: ex.status === "completed" ? "var(--success, #22c55e)" : ex.status === "running" ? "var(--amber-500)" : "var(--error, #ef4444)" }}>{ex.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Sessions Section ───────────────────────────────────────

function SessionsSection({ sessions, agents, base }: { sessions: AgentSession[]; agents: AgentDef[]; base: string }) {
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [events, setEvents] = React.useState<SessionEvent[]>([]);

  const loadEvents = async (sessionId: string) => {
    try {
      const res = await fetch(`${base}/api/agent-sessions/${sessionId}/events`);
      const data = await res.json();
      setEvents(data.events || []);
    } catch { setEvents([]); }
  };

  const toggleExpand = (id: string) => {
    if (expandedId === id) { setExpandedId(null); setEvents([]); }
    else { setExpandedId(id); loadEvents(id); }
  };

  const agentName = (id: string) => agents.find((a) => a.id === id)?.name || id;

  return (
    <div>
      <SectionHeader title="Recent Sessions" count={sessions.length} />
      {sessions.length === 0 ? (
        <EmptyState text="暂无执行记录" />
      ) : (
        sessions.map((s) => (
          <div key={s.id} className="border-b" style={{ borderColor: "var(--glass-border)" }}>
            <div className="px-4 py-2.5 flex items-center gap-2.5 cursor-pointer hover:bg-black/[0.02] transition-colors" onClick={() => toggleExpand(s.id)}>
              <StatusDot status={s.status === "completed" ? "ok" : s.status === "running" ? "active" : s.status === "failed" ? "error" : "off"} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[12px] font-medium truncate" style={{ color: "var(--text-heading)" }}>{agentName(s.agentId)}</span>
                  <span className="text-[9px] px-1.5 py-0.5 rounded shrink-0" style={{ background: "var(--glass-bg)", color: "var(--text-faint)", border: "1px solid var(--glass-border)" }}>{s.triggeredBy}</span>
                </div>
                <div className="text-[11px] mt-0.5 truncate" style={{ color: "var(--text-muted)" }}>{s.prompt.slice(0, 80)}{s.prompt.length > 80 ? "..." : ""}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-[10px]" style={{ color: "var(--text-faint)" }}>
                {s.costUsd != null && <span>${s.costUsd.toFixed(3)}</span>}
                {s.numTurns != null && <span>{s.numTurns}t</span>}
                <span>{s.createdAt.slice(11, 19)}</span>
                <svg className={`w-3.5 h-3.5 transition-transform ${expandedId === s.id ? "rotate-90" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
              </div>
            </div>

            {expandedId === s.id && (
              <div className="px-4 pb-3">
                {s.errorMessage && (
                  <div className="mb-2 p-2 rounded text-[11px]" style={{ background: "rgba(239,68,68,0.1)", color: "var(--error, #ef4444)" }}>
                    {s.errorMessage.slice(0, 300)}
                  </div>
                )}
                <div className="space-y-1 max-h-[300px] overflow-y-auto">
                  {events.length === 0 ? (
                    <div className="text-[11px] py-2" style={{ color: "var(--text-faint)" }}>Loading events...</div>
                  ) : (
                    events.map((ev) => {
                      let label = ev.event_type;
                      let detail = "";
                      try {
                        const payload = JSON.parse(ev.payload_json);
                        if (ev.event_type === "assistant" && payload.message?.content) {
                          const texts = payload.message.content.filter((b: Record<string, unknown>) => b.type === "text").map((b: Record<string, unknown>) => b.text).join(" ");
                          detail = texts.slice(0, 200);
                          const tools = payload.message.content.filter((b: Record<string, unknown>) => b.type === "tool_use").map((b: Record<string, unknown>) => b.name);
                          if (tools.length) label = `assistant + ${tools.join(", ")}`;
                        }
                        if (ev.event_type === "result") {
                          detail = `${payload.subtype} · $${payload.total_cost_usd?.toFixed(4) || "?"} · ${payload.num_turns || "?"}t`;
                        }
                        if (ev.event_type === "system") {
                          label = `system/${payload.subtype || ""}`;
                          if (payload.session_id) detail = `session: ${payload.session_id.slice(0, 12)}...`;
                        }
                      } catch { /* */ }
                      return (
                        <div key={ev.id} className="flex gap-2 py-1 px-2 rounded" style={{ background: "var(--glass-bg)" }}>
                          <span className="text-[10px] shrink-0 w-14 text-right font-mono" style={{ color: "var(--text-faint)" }}>{ev.created_at.slice(11, 19)}</span>
                          <span className="text-[10px] shrink-0 font-semibold" style={{ color: "var(--amber-600)" }}>{label}</span>
                          {detail && <span className="text-[10px] truncate" style={{ color: "var(--text-body)" }}>{detail}</span>}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ACTIVITY TAB
// ═══════════════════════════════════════════════════════════════

function ActivityTab({ feedEvents, traces }: { feedEvents: FeedEvent[]; traces: TraceRow[] }) {
  const [view, setView] = React.useState<"feed" | "traces">("feed");
  return (
    <div>
      <div className="px-4 py-2 flex gap-1" style={{ borderBottom: "1px solid var(--glass-border)" }}>
        {(["feed", "traces"] as const).map((v) => (
          <button key={v} onClick={() => setView(v)} className="px-3 py-1 text-[10px] font-semibold rounded-md" style={{ background: view === v ? "var(--amber-600)" : "transparent", color: view === v ? "white" : "var(--text-muted)" }}>
            {v === "feed" ? "Feed Events" : "API Traces"}
          </button>
        ))}
      </div>
      {view === "feed" ? (
        feedEvents.length === 0 ? <EmptyState text="No feed events yet" /> : (
          <div className="divide-y" style={{ borderColor: "var(--glass-border)" }}>
            {feedEvents.map((e) => {
              let tags: string[] = [];
              try { tags = JSON.parse(e.tags); } catch { /* */ }
              return (
                <div key={e.id} className="px-4 py-2">
                  <div className="flex items-start gap-2">
                    <span className="text-[10px] font-mono shrink-0 mt-0.5 px-1 rounded" style={{ background: `rgba(245,158,11,${e.significance})`, color: "var(--text-heading)" }}>{e.significance.toFixed(1)}</span>
                    <div className="flex-1 min-w-0">
                      <div className="text-[11px]" style={{ color: "var(--text-body)" }}>{e.content}</div>
                      <div className="text-[10px] mt-0.5 flex gap-1.5 flex-wrap" style={{ color: "var(--text-faint)" }}>
                        {tags.map((t) => <span key={t} className="px-1 rounded" style={{ background: "var(--glass-bg)" }}>{t}</span>)}
                        <span>{e.timestamp.slice(11, 19)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        traces.length === 0 ? <EmptyState text="No API traces" /> : (
          <div className="font-mono text-[10px]">
            {traces.map((t) => (
              <div key={t.id} className="px-4 py-1.5 flex items-center gap-2 border-b" style={{ borderColor: "var(--glass-border)" }}>
                <span style={{ color: "var(--text-faint)" }}>{t.timestamp.slice(11, 19)}</span>
                <span className="font-semibold" style={{ color: t.method === "GET" ? "var(--text-muted)" : "var(--amber-600)" }}>{t.method}</span>
                <span className="flex-1 truncate" style={{ color: "var(--text-body)" }}>{t.path}</span>
                <span style={{ color: t.response_status >= 400 ? "var(--error, #ef4444)" : "var(--success, #22c55e)" }}>{t.response_status}</span>
                <span style={{ color: "var(--text-faint)" }}>{t.duration_ms}ms</span>
              </div>
            ))}
          </div>
        )
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// SETTINGS TAB
// ═══════════════════════════════════════════════════════════════

function SettingsTab() {
  const [openSection, setOpenSection] = React.useState<string | null>("sync");
  const toggle = (id: string) => setOpenSection(openSection === id ? null : id);

  return (
    <div>
      <SettingsSection title="Agent Sync" id="sync" isOpen={openSection === "sync"} onToggle={() => toggle("sync")}>
        <AgentSyncPanel />
      </SettingsSection>
      <SettingsSection title="Auto-Context" id="context" isOpen={openSection === "context"} onToggle={() => toggle("context")}>
        <AutoContextPanel />
      </SettingsSection>
    </div>
  );
}

function SettingsSection({ title, id, isOpen, onToggle, children }: {
  title: string; id: string; isOpen: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  return (
    <div style={{ borderBottom: "1px solid var(--glass-border)" }}>
      <button onClick={onToggle} className="w-full flex items-center justify-between px-4 py-3 text-left" style={{ color: "var(--text-heading)" }}>
        <div className="flex items-center gap-2">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="transition-transform" style={{ transform: isOpen ? "rotate(90deg)" : "rotate(0deg)" }}><path d="M9 18l6-6-6-6" /></svg>
          <span className="text-[12px] font-semibold">{title}</span>
        </div>
      </button>
      {isOpen && children}
    </div>
  );
}
