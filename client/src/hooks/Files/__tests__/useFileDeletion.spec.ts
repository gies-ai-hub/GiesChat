import { act, renderHook } from '@testing-library/react';
import { EToolResources, FileSources } from 'librechat-data-provider';
import type { ExtendedFile } from '~/common';
import useFileDeletion from '../useFileDeletion';

const doc = (file_id: string): ExtendedFile => ({
  file_id,
  filepath: 'document_parser',
  source: FileSources.text,
  embedded: false,
  progress: 1,
  size: 1,
});

describe('useFileDeletion', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const setup = () => {
    const mutateAsync = jest.fn().mockResolvedValue({});
    const hook = renderHook(() =>
      useFileDeletion({ mutateAsync, agent_id: 'agent_1', tool_resource: EToolResources.context }),
    );
    return { mutateAsync, ...hook };
  };

  it('sends removals made within a second as one request', () => {
    const { result, mutateAsync } = setup();
    act(() => result.current.deleteFile({ file: doc('a') }));
    act(() => result.current.deleteFile({ file: doc('b') }));
    expect(mutateAsync).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(1000));
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync.mock.calls[0][0].files.map((f: { file_id: string }) => f.file_id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('includes the removal that empties the list, which unmounts it in the same update', () => {
    const { result, mutateAsync, unmount } = setup();
    act(() => result.current.deleteFile({ file: doc('a') }));
    act(() => {
      result.current.deleteFile({ file: doc('b') });
      unmount();
    });
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync.mock.calls[0][0].files.map((f: { file_id: string }) => f.file_id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('still sends a pending removal when the list unmounts before the second is up', () => {
    const { result, mutateAsync, unmount } = setup();
    act(() => result.current.deleteFile({ file: doc('a') }));
    unmount();
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync).toHaveBeenCalledWith({
      files: [expect.objectContaining({ file_id: 'a' })],
      agent_id: 'agent_1',
      tool_resource: EToolResources.context,
    });
  });
});
