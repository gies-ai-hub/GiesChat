import axios from 'axios';
import { logger } from '@librechat/data-schemas';
import { generateShortLivedToken } from '~/crypto/jwt';
import { logAxiosError } from '~/utils/axios';

/** A RAG API search hit: the passage and its distance from the query (lower is closer) */
export type RagSearchHit = [
  {
    page_content: string;
    metadata: { file_id?: string; user_id?: string; source?: string; page?: number };
  },
  number,
];

interface SearchRagFilesParams {
  /** Short-lived JWT for the RAG API */
  token: string;
  /** The caller; passages embedded under this id are theirs */
  userId: string;
  /** The agent whose documents are searched; passages embedded under it are allowed too */
  entityId?: string;
  fileIds: string[];
  query: string;
  limit?: number;
  /** Most passages any one file may contribute */
  perFile?: number;
}

/**
 * Searches many embedded files with one `/query_multiple` request, which embeds the query once.
 * One `/query` per file meant 48 requests per search on a 48-document agent, and the RAG API
 * stalled for seconds under those bursts. Capping each file at `perFile` passages reproduces
 * what per-file `/query` calls with `k: perFile` returned. `/query_multiple` skips the ownership
 * check `/query` makes, so passages embedded under anyone but the caller or `entityId` are
 * dropped here. Resolves `null` when the request fails.
 */
export async function searchRagFiles({
  token,
  userId,
  entityId,
  fileIds,
  query,
  limit = 10,
  perFile = 5,
}: SearchRagFilesParams): Promise<RagSearchHit[] | null> {
  if (fileIds.length === 0) {
    return [];
  }

  let data: RagSearchHit[];
  try {
    const response = await axios.post<RagSearchHit[]>(
      `${process.env.RAG_API_URL}/query_multiple`,
      { query, file_ids: fileIds, k: limit * perFile },
      { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } },
    );
    data = response.data;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) {
      return [];
    }
    logAxiosError({ message: '[searchRagFiles] RAG API search failed', error });
    return null;
  }

  const owners = new Set([userId, entityId]);
  const perFileCount = new Map<string, number>();
  const hits: RagSearchHit[] = [];
  for (const hit of data) {
    if (hits.length === limit) {
      break;
    }
    const { file_id = '', user_id } = hit[0].metadata;
    if (user_id != null && !owners.has(user_id)) {
      continue;
    }
    const count = (perFileCount.get(file_id) ?? 0) + 1;
    perFileCount.set(file_id, count);
    if (count <= perFile) {
      hits.push(hit);
    }
  }
  return hits;
}

interface DeleteRagFileParams {
  /** The user ID. Required for authentication. If not provided, the function returns false and logs an error. */
  userId: string;
  /** The file object. Must have `embedded` and `file_id` properties. */
  file: {
    file_id: string;
    embedded?: boolean;
  };
}

/**
 * Deletes embedded document(s) from the RAG API.
 * This is a shared utility function used by all file storage strategies
 * (S3, Azure, Firebase, Local) to delete RAG embeddings when a file is deleted.
 *
 * @param params - The parameters object.
 * @param params.userId - The user ID for authentication.
 * @param params.file - The file object. Must have `embedded` and `file_id` properties.
 * @returns Returns true if deletion was successful or skipped, false if there was an error.
 */
export async function deleteRagFile({ userId, file }: DeleteRagFileParams): Promise<boolean> {
  if (!file.embedded || !process.env.RAG_API_URL) {
    return true;
  }

  if (!userId) {
    logger.error('[deleteRagFile] No user ID provided');
    return false;
  }

  const jwtToken = generateShortLivedToken(userId);

  try {
    await axios.delete(`${process.env.RAG_API_URL}/documents`, {
      headers: {
        Authorization: `Bearer ${jwtToken}`,
        'Content-Type': 'application/json',
        accept: 'application/json',
      },
      data: [file.file_id],
    });
    logger.debug(`[deleteRagFile] Successfully deleted document ${file.file_id} from RAG API`);
    return true;
  } catch (error) {
    const axiosError = error as { response?: { status?: number }; message?: string };
    if (axiosError.response?.status === 404) {
      logger.warn(
        `[deleteRagFile] Document ${file.file_id} not found in RAG API, may have been deleted already`,
      );
      return true;
    } else {
      logger.error('[deleteRagFile] Error deleting document from RAG API:', axiosError.message);
      return false;
    }
  }
}
