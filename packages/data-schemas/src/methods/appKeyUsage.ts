import type { Model, PipelineStage } from 'mongoose';
import type { IConversation } from '~/types';
import type { ITransaction } from '~/schema/transaction';

export interface AppKeyUsageRow {
  apiKeyId: string;
  tokensIn: number;
  tokensOut: number;
  conversations: number;
  users: number;
}

export interface AppKeyAgentUsageRow extends AppKeyUsageRow {
  agentId: string;
}

export interface AppKeyUsageMethods {
  aggregateAppKeyUsage: (scope: {
    keyIds: string[];
    since: Date;
  }) => Promise<{ byAgent: AppKeyAgentUsageRow[]; byKey: AppKeyUsageRow[] }>;
}

const sumOf = (field: string) => ({ $sum: field });

export function createAppKeyUsageMethods(mongoose: typeof import('mongoose')): AppKeyUsageMethods {
  /**
   * Tokens of the key's conversations active in the window, from their transactions in the
   * window: `prompt` is in, `completion` is out. The join carries its own tenant predicate,
   * as in `usage.ts`, because `$lookup` runs outside Mongoose middleware.
   * ponytail: `users` is a set per group; fine per app, revisit for apps with huge audiences.
   */
  async function aggregateAppKeyUsage({ keyIds, since }: { keyIds: string[]; since: Date }) {
    if (keyIds.length === 0) {
      return { byAgent: [], byKey: [] };
    }
    const Conversation = mongoose.models.Conversation as Model<IConversation>;
    // eslint-disable-next-line no-restricted-syntax
    const transactions = (mongoose.models.Transaction as Model<ITransaction>).collection.name;
    const group = (id: Record<string, string>): PipelineStage.FacetPipelineStage[] => [
      {
        $group: {
          _id: id,
          tokensIn: sumOf('$tokensIn'),
          tokensOut: sumOf('$tokensOut'),
          conversations: { $sum: 1 },
          users: { $addToSet: '$user' },
        },
      },
      {
        $project: {
          _id: 0,
          apiKeyId: '$_id.apiKeyId',
          agentId: '$_id.agentId',
          tokensIn: 1,
          tokensOut: 1,
          conversations: 1,
          users: { $size: '$users' },
        },
      },
    ];
    const [result] = await Conversation.aggregate<{
      byAgent: AppKeyAgentUsageRow[];
      byKey: AppKeyUsageRow[];
    }>([
      { $match: { apiKeyId: { $in: keyIds }, updatedAt: { $gte: since } } },
      {
        $lookup: {
          from: transactions,
          let: { conversationId: '$conversationId', tenantId: '$tenantId' },
          pipeline: [
            {
              $match: {
                createdAt: { $gte: since },
                tokenType: { $in: ['prompt', 'completion'] },
                $expr: {
                  $and: [
                    { $eq: ['$conversationId', '$$conversationId'] },
                    { $eq: [{ $ifNull: ['$tenantId', '$$tenantId'] }, '$$tenantId'] },
                  ],
                },
              },
            },
            { $group: { _id: '$tokenType', tokens: { $sum: { $abs: '$rawAmount' } } } },
          ],
          as: 'usage',
        },
      },
      {
        $project: {
          apiKeyId: 1,
          agent_id: 1,
          user: 1,
          tokensIn: tokensOf('prompt'),
          tokensOut: tokensOf('completion'),
        },
      },
      {
        $facet: {
          byAgent: group({ apiKeyId: '$apiKeyId', agentId: '$agent_id' }),
          byKey: group({ apiKeyId: '$apiKeyId' }),
        },
      },
    ]);
    return {
      byAgent: result?.byAgent ?? [],
      byKey: (result?.byKey ?? []).map(
        ({ apiKeyId, tokensIn, tokensOut, conversations, users }) => ({
          apiKeyId,
          tokensIn,
          tokensOut,
          conversations,
          users,
        }),
      ),
    };
  }

  return { aggregateAppKeyUsage };
}

function tokensOf(tokenType: string) {
  return {
    $ifNull: [
      {
        $first: {
          $map: {
            input: { $filter: { input: '$usage', cond: { $eq: ['$$this._id', tokenType] } } },
            in: '$$this.tokens',
          },
        },
      },
      0,
    ],
  };
}
