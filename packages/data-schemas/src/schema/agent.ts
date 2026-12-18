import { Schema } from 'mongoose';
import type { IAgent } from '~/types';

const agentSchema: Schema<IAgent> = new Schema<IAgent>(
  {
    id: {
      type: String,
      required: true,
    },
    name: {
      type: String,
    },
    description: {
      type: String,
    },
    instructions: {
      type: String,
    },
    avatar: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    provider: {
      type: String,
      required: true,
    },
    model: {
      type: String,
      required: true,
    },
    model_parameters: {
      type: Object,
    },
    artifacts: {
      type: String,
    },
    access_level: {
      type: Number,
    },
    recursion_limit: {
      type: Number,
    },
    tools: {
      type: [String],
      default: undefined,
    },
    skills: {
      type: [String],
      default: undefined,
    },
    skills_enabled: {
      type: Boolean,
      default: undefined,
    },
    tool_kwargs: {
      type: [{ type: Schema.Types.Mixed }],
    },
    actions: {
      type: [String],
      default: undefined,
    },
    author: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    authorName: {
      type: String,
      default: undefined,
    },
    hide_sequential_outputs: {
      type: Boolean,
    },
    end_after_tools: {
      type: Boolean,
    },
    stateful_code_sessions: {
      type: Boolean,
    },
    /** @deprecated Use edges instead */
    agent_ids: {
      type: [String],
    },
    edges: {
      type: [{ type: Schema.Types.Mixed }],
      default: [],
    },
    conversation_starters: {
      type: [String],
      default: [],
    },
    tool_resources: {
      type: Schema.Types.Mixed,
      default: {},
    },
    versions: {
      type: [Schema.Types.Mixed],
      default: [],
    },
    category: {
      type: String,
      trim: true,
      index: true,
      default: 'general',
    },
    course: {
      type: String,
      trim: true,
      maxlength: 64,
    },
    /** Pick GPT-6 Luna or GPT-6.2 Sol for each student message; `model` is the fallback. */
    autoModel: {
      type: Boolean,
    },
    /** Which surface built this agent. A UI hint for filtering — never an access check. */
    createdVia: {
      type: String,
      trim: true,
      index: true,
    },
    /** Public-embed settings. `key` is the link credential, so it is never selected by default. */
    embed: {
      type: new Schema(
        {
          key: { type: String, select: false, index: true, sparse: true },
          audience: { type: String, enum: ['public', 'illinois'], default: 'public' },
          greeting: { type: String, maxlength: 1000 },
          theme: { type: String, enum: ['light', 'dark'] },
        },
        { _id: false },
      ),
      default: undefined,
    },
    /** Written only by the dashboard's transcripts endpoint; absent means off. */
    transcripts: {
      type: new Schema(
        { enabled: { type: Boolean, required: true }, since: { type: Date, required: true } },
        { _id: false },
      ),
      default: undefined,
    },
    /** User ids allowed to make their own draft of this agent. Written only by the dashboard's collaborators endpoint. */
    collaborators: {
      type: [String],
      default: undefined,
      index: true,
    },
    /** Invited emails with no GiesChat account yet; claimed into `collaborators` on first sign-in. */
    pendingCollaborators: {
      type: [String],
      default: undefined,
      index: true,
    },
    /** User ids who run this agent with its author: edit production and post drafts, never delete or set roles. */
    coAdmins: {
      type: [String],
      default: undefined,
      index: true,
    },
    /** Invited co-admin emails with no account yet; claimed into `coAdmins` on first sign-in. */
    pendingCoAdmins: {
      type: [String],
      default: undefined,
      index: true,
    },
    /** User ids who own this agent with its author, with every owner power: delete, roles, transfer. */
    coOwners: {
      type: [String],
      default: undefined,
      index: true,
    },
    /** Invited owner emails with no account yet; claimed into `coOwners` on first sign-in. */
    pendingCoOwners: {
      type: [String],
      default: undefined,
      index: true,
    },
    /** Set on a draft: the id of the production agent it was cloned from. Its presence hides the agent from dashboard lists. */
    draftOf: {
      type: String,
      index: true,
    },
    /** Production's saved-version count when this draft was cloned or last updated; a higher count on production means it moved on. */
    draftBase: {
      type: Number,
    },
    /** The production version this draft became when it was posted. */
    postedVersion: {
      type: Number,
    },
    /** The `draftBase` its owner was last emailed about; equal to `draftBase` means do not email again. */
    notifiedBase: {
      type: Number,
    },
    support_contact: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    is_promoted: {
      type: Boolean,
      default: false,
      index: true,
    },
    /** MCP server names extracted from tools for efficient querying */
    mcpServerNames: {
      type: [String],
      default: [],
      index: true,
    },
    /** Per-tool configuration (defer_loading, allowed_callers) */
    tool_options: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    /** Subagent spawning configuration — isolated-context child agents. */
    subagents: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    /** Memory partition: 'agent' isolates memories per (user, agent); default shared pool */
    memory_scope: {
      type: String,
      enum: ['user', 'agent'],
      default: undefined,
    },
    tenantId: {
      type: String,
      index: true,
    },
  },
  {
    timestamps: true,
  },
);

agentSchema.index({ id: 1, tenantId: 1 }, { unique: true });
agentSchema.index({ updatedAt: -1, _id: 1 });
agentSchema.index({ 'edges.to': 1 });

export default agentSchema;
