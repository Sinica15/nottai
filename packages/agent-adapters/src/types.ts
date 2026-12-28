import type { AgentEvent, AgentId, RunAssignment } from "@pos/contracts";

export interface AgentCapabilities {
  id: AgentId;
  /** Real adapters talk to a real agent; mock adapters are explicit fakes. */
  mock: boolean;
  streaming: boolean;
  resume: boolean;
  toolCalls: boolean;
  approvals: boolean;
}

export interface RunContext {
  assignment: RunAssignment;
  /** Resolved absolute working directory. */
  cwd: string;
  signal: AbortSignal;
}

export interface AgentAdapter {
  readonly id: AgentId;
  /** Resolves false if the underlying CLI/service is not usable on this machine. */
  isAvailable(): Promise<{ ok: boolean; reason?: string }>;
  capabilities(): AgentCapabilities;
  /** Runs one turn. Creates a native session or resumes assignment.nativeSessionId. */
  run(ctx: RunContext): AsyncIterable<AgentEvent>;
}
