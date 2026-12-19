import { useMutation, useQueryClient } from '@tanstack/react-query';
import { QueryKeys, MutationKeys, dataService, DynamicQueryKeys } from 'librechat-data-provider';
import type { UseMutationResult } from '@tanstack/react-query';
import type {
  AdminTester,
  AdminReviewInput,
  AdminReviewSaved,
  AdminAgentPeople,
  AdminTransferAgent,
  AgentEmbedSettings,
  AdminApiKeyCreateParams,
  AdminApiKeyCreateResponse,
  AdminDashboardPanel,
  AdminModelTestRequest,
  AdminSuggestQuestionsRequest,
  AdminPromptBuilderRequest,
  AdminPromptBuilderWriteResponse,
  AdminPromptBuilderQuestionsResponse,
  AdminSuggestQuestionsResponse,
  AdminOpenDraftResponse,
  AdminPostDraftResponse,
  AdminDraftUpdateRequest,
  AdminDraftUpdateResponse,
  AdminModelTestResponse,
  AdminAgentEmbedResponse,
  AdminCollaboratorsResponse,
  AdminAgentChatAccessResponse,
  AdminDashboardLayoutResponse,
  AdminWeeklyDigest,
  AdminWeeklyDigestTestResponse,
  AdminWebsiteSaveResponse,
  AdminWebsitePreviewResponse,
  AdminAgentTranscriptsResponse,
} from 'librechat-data-provider';

/**
 * Saves the caller's panel layout. On failure the layout query is invalidated so the
 * UI snaps back to what is actually stored rather than showing a layout that was
 * never saved.
 */
export const useUpdateAdminDashboardLayoutMutation = (): UseMutationResult<
  AdminDashboardLayoutResponse,
  unknown,
  AdminDashboardPanel[]
> => {
  const queryClient = useQueryClient();

  return useMutation(
    (panels: AdminDashboardPanel[]) => dataService.updateAdminDashboardLayout(panels),
    {
      mutationKey: [MutationKeys.updateAdminDashboardLayout],
      onSuccess: (data) => {
        queryClient.setQueryData([QueryKeys.adminDashboardLayout], data);
      },
      onError: () => {
        queryClient.invalidateQueries([QueryKeys.adminDashboardLayout]);
      },
    },
  );
};

/** Saves the caller's weekly email; the response is what the server kept after its scope check. */
export const useUpdateAdminWeeklyDigestMutation = (): UseMutationResult<
  AdminWeeklyDigest,
  unknown,
  AdminWeeklyDigest
> => {
  const queryClient = useQueryClient();

  return useMutation(
    (settings: AdminWeeklyDigest) => dataService.updateAdminWeeklyDigest(settings),
    {
      mutationKey: [MutationKeys.updateAdminWeeklyDigest],
      onSuccess: (data) => {
        queryClient.setQueryData([QueryKeys.adminWeeklyDigest], data);
      },
    },
  );
};

/** Grants `test:features` to the account with this Illinois address. */
export const useAddAdminTesterMutation = (): UseMutationResult<
  { tester: AdminTester },
  unknown,
  string
> => {
  const queryClient = useQueryClient();
  return useMutation((email: string) => dataService.addAdminTester(email), {
    onSuccess: () => queryClient.invalidateQueries([QueryKeys.adminTesters]),
  });
};

export const useRemoveAdminTesterMutation = (): UseMutationResult<void, unknown, string> => {
  const queryClient = useQueryClient();
  return useMutation((userId: string) => dataService.removeAdminTester(userId), {
    onSuccess: () => queryClient.invalidateQueries([QueryKeys.adminTesters]),
  });
};

export const useSaveAdminReviewMutation = (): UseMutationResult<
  AdminReviewSaved,
  unknown,
  { messageId: string; input: AdminReviewInput }
> => useMutation(({ messageId, input }) => dataService.saveAdminReview(messageId, input));

export const useUndoAdminReviewMutation = (): UseMutationResult<void, unknown, string> =>
  useMutation((messageId: string) => dataService.undoAdminReview(messageId));

/** Emails the caller a sample of the weekly email; nothing is saved. */
export const useSendAdminWeeklyDigestTestMutation = (): UseMutationResult<
  AdminWeeklyDigestTestResponse,
  unknown,
  AdminWeeklyDigest
> =>
  useMutation((settings: AdminWeeklyDigest) => dataService.sendAdminWeeklyDigestTest(settings), {
    mutationKey: [MutationKeys.sendAdminWeeklyDigestTest],
  });

/** Both embed mutations refresh the usage list, which is where the row's embed state lives. */
export const useUpdateAdminAgentEmbedMutation = (): UseMutationResult<
  AdminAgentEmbedResponse,
  unknown,
  { agentId: string; settings: AgentEmbedSettings }
> => {
  const queryClient = useQueryClient();
  return useMutation(
    ({ agentId, settings }) => dataService.updateAdminAgentEmbed(agentId, settings),
    {
      mutationKey: [MutationKeys.updateAdminAgentEmbed],
      onSuccess: () => {
        queryClient.invalidateQueries([QueryKeys.adminAgentUsage]);
        queryClient.invalidateQueries([QueryKeys.adminAgentDrafts]);
      },
    },
  );
};

/** Ensures an admin can see someone else's agent in chat; a new grant refreshes the chat's agent list. */
export const useOpenAdminAgentChatMutation = (): UseMutationResult<
  AdminAgentChatAccessResponse,
  unknown,
  string
> => {
  const queryClient = useQueryClient();
  return useMutation((agentId: string) => dataService.openAdminAgentChat(agentId), {
    mutationKey: [MutationKeys.openAdminAgentChat],
    onSuccess: ({ granted }) => {
      if (granted) {
        return queryClient.invalidateQueries({ queryKey: [QueryKeys.agents], refetchType: 'all' });
      }
    },
  });
};

export const useRevokeAdminAgentEmbedMutation = (): UseMutationResult<
  AdminAgentEmbedResponse,
  unknown,
  string
> => {
  const queryClient = useQueryClient();
  return useMutation((agentId: string) => dataService.revokeAdminAgentEmbed(agentId), {
    mutationKey: [MutationKeys.updateAdminAgentEmbed],
    onSuccess: () => {
      queryClient.invalidateQueries([QueryKeys.adminAgentUsage]);
      queryClient.invalidateQueries([QueryKeys.adminAgentDrafts]);
    },
  });
};

/** The full key is only in this response; the list query never sees it. */
export const useCreateAdminApiKeyMutation = (): UseMutationResult<
  AdminApiKeyCreateResponse,
  unknown,
  AdminApiKeyCreateParams & { agentId: string }
> => {
  const queryClient = useQueryClient();
  return useMutation(
    ({ agentId, ...params }) => dataService.createAdminAgentApiKey(agentId, params),
    {
      mutationKey: [MutationKeys.createAdminApiKey],
      onSuccess: () => {
        queryClient.invalidateQueries([QueryKeys.adminApiKeys]);
      },
    },
  );
};

export const useRevokeAdminApiKeyMutation = (): UseMutationResult<
  { deleted: boolean },
  unknown,
  string
> => {
  const queryClient = useQueryClient();
  return useMutation((keyId: string) => dataService.revokeAdminApiKey(keyId), {
    mutationKey: [MutationKeys.revokeAdminApiKey],
    onSuccess: () => {
      queryClient.invalidateQueries([QueryKeys.adminApiKeys]);
    },
  });
};

export const useUpdateAdminAgentCollaboratorsMutation = (): UseMutationResult<
  AdminCollaboratorsResponse,
  unknown,
  AdminAgentPeople & { agentId: string }
> => {
  const queryClient = useQueryClient();
  return useMutation(
    ({ agentId, ...people }) => dataService.updateAdminAgentCollaborators(agentId, people),
    {
      mutationKey: [MutationKeys.updateAdminAgentCollaborators],
      onSuccess: (_data, { agentId }) => {
        queryClient.invalidateQueries([QueryKeys.adminAgentDrafts, agentId]);
        queryClient.invalidateQueries([QueryKeys.adminAgentUsage]);
      },
    },
  );
};

/** Ownership changes who sees the row, what it lets them do, and the chat's agent list. */
export const useTransferAdminAgentMutation = (): UseMutationResult<
  AdminCollaboratorsResponse,
  unknown,
  AdminTransferAgent & { agentId: string }
> => {
  const queryClient = useQueryClient();
  return useMutation(
    ({ agentId, ...transfer }) => dataService.transferAdminAgent(agentId, transfer),
    {
      mutationKey: [MutationKeys.transferAdminAgent],
      onSuccess: (_data, { agentId }) => {
        queryClient.invalidateQueries([QueryKeys.adminAgentDrafts, agentId]);
        queryClient.invalidateQueries([QueryKeys.adminAgentUsage]);
        queryClient.invalidateQueries([QueryKeys.agents]);
      },
    },
  );
};

/** Nothing is cached or invalidated: a model test writes nothing. */
export const useRunAdminModelTestMutation = (): UseMutationResult<
  AdminModelTestResponse,
  unknown,
  AdminModelTestRequest
> =>
  useMutation((payload: AdminModelTestRequest) => dataService.runAdminModelTest(payload), {
    mutationKey: [MutationKeys.runAdminModelTest],
  });

/** The prompt builder's two calls; nothing is cached, and only "Use" ever touches the form. */
export const useAskPromptBuilderQuestionsMutation = (): UseMutationResult<
  AdminPromptBuilderQuestionsResponse,
  unknown,
  AdminPromptBuilderRequest
> =>
  useMutation(
    (payload: AdminPromptBuilderRequest) => dataService.askPromptBuilderQuestions(payload),
    { mutationKey: [MutationKeys.askPromptBuilderQuestions] },
  );

export const useWritePromptBuilderMutation = (): UseMutationResult<
  AdminPromptBuilderWriteResponse,
  unknown,
  AdminPromptBuilderRequest
> =>
  useMutation(
    (payload: AdminPromptBuilderRequest) => dataService.writePromptBuilderPrompt(payload),
    { mutationKey: [MutationKeys.writePromptBuilderPrompt] },
  );

/** Nothing is cached or invalidated: the drafted questions only fill the builder form. */
export const useSuggestAdminQuestionsMutation = (): UseMutationResult<
  AdminSuggestQuestionsResponse,
  unknown,
  AdminSuggestQuestionsRequest
> =>
  useMutation(
    (payload: AdminSuggestQuestionsRequest) => dataService.suggestAdminQuestions(payload),
    { mutationKey: [MutationKeys.suggestAdminQuestions] },
  );

export const useOpenAdminAgentDraftMutation = (): UseMutationResult<
  AdminOpenDraftResponse,
  unknown,
  string
> => {
  const queryClient = useQueryClient();
  return useMutation((agentId: string) => dataService.openAdminAgentDraft(agentId), {
    mutationKey: [MutationKeys.openAdminAgentDraft],
    onSuccess: (_data, agentId) => {
      queryClient.invalidateQueries([QueryKeys.adminAgentDrafts, agentId]);
      queryClient.invalidateQueries([QueryKeys.adminAgentUsage]);
    },
  });
};

/** Posting changes production's version and the draft's state, so both lists refresh. */
export const usePostAdminAgentDraftMutation = (): UseMutationResult<
  AdminPostDraftResponse,
  unknown,
  { agentId: string; draftId: string }
> => {
  const queryClient = useQueryClient();
  return useMutation(({ agentId, draftId }) => dataService.postAdminAgentDraft(agentId, draftId), {
    mutationKey: [MutationKeys.postAdminAgentDraft],
    onSuccess: (_data, { agentId }) => {
      queryClient.invalidateQueries([QueryKeys.adminAgentDrafts, agentId]);
      queryClient.invalidateQueries([QueryKeys.adminAgentUsage]);
    },
  });
};

/**
 * Rewrites the draft, so its builder form, its row in the drafts list and the cached
 * preview all refetch; production is untouched.
 */
export const useUpdateAdminAgentDraftMutation = (): UseMutationResult<
  AdminDraftUpdateResponse,
  unknown,
  { agentId: string; draftId: string; payload: AdminDraftUpdateRequest }
> => {
  const queryClient = useQueryClient();
  return useMutation(
    ({ agentId, draftId, payload }) => dataService.updateAdminAgentDraft(agentId, draftId, payload),
    {
      mutationKey: [MutationKeys.updateAdminAgentDraft],
      onSettled: (_data, _error, { agentId, draftId }) => {
        queryClient.invalidateQueries([QueryKeys.adminAgentDrafts, agentId]);
        queryClient.invalidateQueries([QueryKeys.adminDraftUpdate, agentId, draftId]);
        queryClient.invalidateQueries([QueryKeys.agent, draftId]);
      },
    },
  );
};

/** Test writes nothing, so nothing is cached or invalidated. */
export const usePreviewAdminWebsiteMutation = (): UseMutationResult<
  AdminWebsitePreviewResponse,
  unknown,
  string
> =>
  useMutation((url: string) => dataService.previewAdminWebsite(url), {
    mutationKey: [MutationKeys.previewAdminWebsite],
  });

/** A saved copy is an agent document, so the agent's file list is refetched. */
export const useSaveAdminAgentWebsiteMutation = (): UseMutationResult<
  AdminWebsiteSaveResponse,
  unknown,
  { agentId: string; url: string }
> => {
  const queryClient = useQueryClient();
  return useMutation(
    ({ agentId, url }: { agentId: string; url: string }) =>
      dataService.saveAdminAgentWebsite(agentId, url),
    {
      mutationKey: [MutationKeys.saveAdminAgentWebsite],
      onSuccess: (_data, { agentId }) => {
        queryClient.invalidateQueries(DynamicQueryKeys.agentFiles(agentId));
      },
    },
  );
};

/** The row's switch state lives in the usage list; the conversations list follows it. */
export const useUpdateAdminAgentTranscriptsMutation = (): UseMutationResult<
  AdminAgentTranscriptsResponse,
  unknown,
  { agentId: string; enabled: boolean }
> => {
  const queryClient = useQueryClient();
  return useMutation(
    ({ agentId, enabled }) => dataService.updateAdminAgentTranscripts(agentId, enabled),
    {
      mutationKey: [MutationKeys.updateAdminAgentTranscripts],
      /** The chat's agent list decides whether students see the transcripts notice. */
      onSuccess: () => {
        queryClient.invalidateQueries([QueryKeys.agents]);
        queryClient.invalidateQueries([QueryKeys.adminAgentUsage]);
        queryClient.invalidateQueries([QueryKeys.adminAgentConversations]);
      },
    },
  );
};
