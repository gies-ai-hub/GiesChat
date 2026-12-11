import React, { createRef } from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { AgentForm } from '~/common';
import { CANVAS_CHANNEL } from '../canvas';
import CanvasImport from '../CanvasImport';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

class MemoryChannel {
  static open: MemoryChannel[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;

  constructor(readonly name: string) {
    MemoryChannel.open.push(this);
  }

  postMessage(data: unknown) {
    MemoryChannel.open
      .filter((channel) => channel !== this && channel.name === this.name)
      .forEach((channel) =>
        setTimeout(() => {
          if (MemoryChannel.open.includes(channel)) {
            channel.onmessage?.({ data });
          }
        }),
      );
  }

  close() {
    MemoryChannel.open = MemoryChannel.open.filter((channel) => channel !== this);
  }
}

beforeAll(() => {
  Object.defineProperty(window, 'BroadcastChannel', {
    value: MemoryChannel,
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  MemoryChannel.open = [];
});

function Wrapper({ children }: { children: React.ReactNode }) {
  const methods = useForm<AgentForm>({
    defaultValues: { name: 'BADM 350 Case Coach' },
  });
  return <FormProvider {...methods}>{children}</FormProvider>;
}

function setup() {
  const onFiles = jest.fn().mockReturnValue({ added: ['a.pdf'], skipped: [], failed: [] });
  const onClose = jest.fn();
  const received: unknown[] = [];
  const other = new MemoryChannel(CANVAS_CHANNEL);
  other.onmessage = ({ data }) => received.push(data);
  render(
    <Wrapper>
      <CanvasImport onFiles={onFiles} onClose={onClose} headingRef={createRef()} />
    </Wrapper>,
  );
  return { onFiles, onClose, received, other };
}

describe('CanvasImport', () => {
  it('renders the bookmark link with the bookmarklet href', () => {
    setup();
    const link = screen.getByRole('link', { name: 'com_ui_canvas_bookmark_label' });
    expect(link.getAttribute('href')).toMatch(/^javascript:/);
    expect(link.getAttribute('href')).toContain('/canvas-import.js');
  });

  it('announces arming to other tabs', async () => {
    const { received } = setup();
    await waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toEqual({ type: 'armed', tab: expect.any(String) });
  });

  it('hands received files to onFiles and answers with the same id', async () => {
    const { onFiles, onClose, received, other } = setup();
    const file = new File(['x'], 'a.pdf');
    other.postMessage({ type: 'files', id: 'r1', course: 'BADM 350', files: [file] });
    await waitFor(() => expect(onClose).toHaveBeenCalledWith('received'));
    expect(onFiles).toHaveBeenCalledWith([file], 'BADM 350');
    await waitFor(() =>
      expect(received).toContainEqual({
        type: 'result',
        id: 'r1',
        agentName: 'BADM 350 Case Coach',
        added: ['a.pdf'],
        skipped: [],
        failed: [],
      }),
    );
  });

  it('stops when another tab arms', async () => {
    const { onClose, other } = setup();
    other.postMessage({ type: 'armed', tab: 'other' });
    await waitFor(() => expect(onClose).toHaveBeenCalledWith('moved'));
  });

  it('Stop waiting closes', () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_canvas_stop' }));
    expect(onClose).toHaveBeenCalledWith('stopped');
  });
});
