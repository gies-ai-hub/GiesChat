import { Document, Types } from 'mongoose';
import type {
  GraphEdge,
  MemoryScope,
  AgentToolOptions,
  AgentToolResources,
  AgentSubagentsConfig,
} from 'librechat-data-provider';

export interface ISupportContact {
  name?: string;
  email?: string;
}

export type AgentEmbedAudience = 'public' | 'illinois';
export type AgentEmbedTheme = 'light' | 'dark';

export interface IAgentEmbed {
  /** Random link credential; `select: false` on the schema, so absent unless asked for. */
  key?: string;
  audience: AgentEmbedAudience;
  /** Shown as the agent's first message in every new embedded chat. */
  greeting?: string;
  /** Unset on links made before the choice existed; read as `light`. */
  theme?: AgentEmbedTheme;
}

/** Professors may read students' conversations with the agent that began at or after `since`. */
export interface IAgentTranscripts {
  enabled: boolean;
  /** When the switch was last turned on; earlier conversations stay unreadable. */
  since: Date;
}

/** The unversioned bookkeeping fields the dashboard's draft endpoints write. */
export type IAgentMeta = Partial<
  Pick<
    IAgent,
    | 'collaborators'
    | 'pendingCollaborators'
    | 'coAdmins'
    | 'pendingCoAdmins'
    | 'coOwners'
    | 'pendingCoOwners'
    | 'author'
    | 'postedVersion'
    | 'draftBase'
    | 'notifiedBase'
  >
>;

export interface IAgent extends Omit<Document, 'model'> {
  id: string;
  name?: string;
  description?: string;
  instructions?: string;
  avatar?: {
    filepath: string;
    source: string;
  };
  provider: string;
  model: string;
  model_parameters?: Record<string, unknown>;
  artifacts?: string;
  access_level?: number;
  recursion_limit?: number;
  tools?: string[];
  skills?: string[];
  skills_enabled?: boolean;
  tool_kwargs?: Array<unknown>;
  actions?: string[];
  author: Types.ObjectId;
  authorName?: string;
  hide_sequential_outputs?: boolean;
  end_after_tools?: boolean;
  stateful_code_sessions?: boolean;
  /** @deprecated Use edges instead */
  agent_ids?: string[];
  edges?: GraphEdge[];
  conversation_starters?: string[];
  tool_resources?: AgentToolResources;
  versions?: Omit<IAgent, 'versions'>[];
  category: string;
  /** Free-text course label shown on the professor dashboard. Display only. */
  course?: string;
  /** Pick GPT-6 Luna or GPT-6.2 Sol for each student message; `model` is the fallback. */
  autoModel?: boolean;
  /** Which surface built this agent. A UI hint for filtering — never an access check. */
  createdVia?: string;
  /** Present only while the agent is embeddable without login; see `IAgentEmbed`. */
  embed?: IAgentEmbed;
  /** Present only while the dashboard switch is on; see `IAgentTranscripts`. Never copied to drafts. */
  transcripts?: IAgentTranscripts;
  /** Users who may clone this agent into a draft of their own. Author-managed. */
  collaborators?: string[];
  /** Invited emails, lowercased, with no account yet; claimed on first sign-in. */
  pendingCollaborators?: string[];
  /** Users who run this agent with its author: edit production and post drafts. Author-managed. */
  coAdmins?: string[];
  /** Invited co-admin emails, lowercased, with no account yet; claimed on first sign-in. */
  pendingCoAdmins?: string[];
  /**
   * Users who own this agent with `author`, with the same powers on the dashboard. `author`
   * stays the one owner upstream needs; when that person stops owning it, a co-owner takes it.
   */
  coOwners?: string[];
  /** Invited owner emails, lowercased, with no account yet; claimed on first sign-in. */
  pendingCoOwners?: string[];
  /** On a draft: the production agent id it was cloned from. */
  draftOf?: string;
  /** On a draft: production's version count at clone time, moved forward when the owner updates it. */
  draftBase?: number;
  /** On a draft: the `draftBase` its owner was last emailed about. */
  notifiedBase?: number;
  /** On a draft: the production version it became when posted. */
  postedVersion?: number;
  support_contact?: ISupportContact;
  is_promoted?: boolean;
  /** MCP server names extracted from tools for efficient querying */
  mcpServerNames?: string[];
  /** Per-tool configuration (defer_loading, allowed_callers) */
  tool_options?: AgentToolOptions;
  /** Subagent spawning configuration — isolated-context child agents. */
  subagents?: AgentSubagentsConfig;
  /** Memory partition: 'agent' isolates memories per (user, agent); default shared pool */
  memory_scope?: MemoryScope;
  tenantId?: string;
}
