import { useCallback } from 'react';
import { MutationKeys } from 'librechat-data-provider';
import { useQueryClient } from '@tanstack/react-query';
import { useLocalize } from '~/hooks';

/** Longer than any real upload, OCR included; only a batch with a file that never started hits it. */
const GIVE_UP_MS = 10 * 60 * 1000;

/**
 * Uploading to a saved agent shows only a hidden spinner. This runs `upload` and, once every
 * picked file has landed or failed, passes `announce` how many were added and how many weren't.
 *
 * Results come from the upload mutations this agent starts while the batch runs. `upload`
 * resolves once its documents have landed; images start their upload later, so a batch with
 * images waits until every file has a result. Why a file failed is told by the upload's toast.
 * If some file never gets a result (an image rejected before its upload starts), the batch
 * stops listening after GIVE_UP_MS without announcing, so no listener outlives it.
 */
export default function useUploadAnnouncement(agentId: string, announce: (text: string) => void) {
  const localize = useLocalize();
  const queryClient = useQueryClient();

  return useCallback(
    async (selected: File[], upload: (files: File[]) => Promise<void>) => {
      const total = selected.length;
      const hasImages = selected.some((file) => file.type.startsWith('image/'));
      const started = new Set<number>();
      const settled = new Set<number>();
      let added = 0;
      let finished = false;

      const stop = () => {
        finished = true;
        clearTimeout(giveUp);
        unsubscribe();
      };
      const giveUp = setTimeout(() => {
        if (!finished) {
          stop();
        }
      }, GIVE_UP_MS);

      const finish = () => {
        if (finished) {
          return;
        }
        stop();
        const failed = total - added;
        announce(
          [
            added > 0 &&
              localize(
                added === 1 ? 'com_agents_documents_added_one' : 'com_agents_documents_added_other',
                { 0: added },
              ),
            failed > 0 && localize('com_agents_documents_failed', { 0: failed, 1: total }),
          ]
            .filter(Boolean)
            .join(' '),
        );
      };

      const unsubscribe = queryClient.getMutationCache().subscribe((event) => {
        const mutation = event?.mutation;
        if (mutation?.options.mutationKey?.[0] !== MutationKeys.fileUpload) {
          return;
        }
        if (event?.type === 'added') {
          started.add(mutation.mutationId);
          return;
        }
        const { status, variables } = mutation.state;
        if (
          !started.has(mutation.mutationId) ||
          settled.has(mutation.mutationId) ||
          (status !== 'success' && status !== 'error') ||
          !(variables instanceof FormData) ||
          variables.get('agent_id') !== agentId
        ) {
          return;
        }
        settled.add(mutation.mutationId);
        if (status === 'success') {
          added += 1;
        }
        if (settled.size >= total) {
          finish();
        }
      });

      try {
        await upload(selected);
      } finally {
        if (!hasImages || settled.size >= total) {
          finish();
        }
      }
    },
    [agentId, announce, localize, queryClient],
  );
}
