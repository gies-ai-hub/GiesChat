import React, { createRef } from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import type { AgentForm } from '~/common';
import { CANVAS_CHANNEL, CANVAS_MEMORY_KEY } from '../canvas';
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

  describe('after a send from this browser', () => {
    afterEach(() => localStorage.clear());

    it('shows both setup steps and the tip until something has been sent', () => {
      setup();
      expect(screen.getByText('com_ui_canvas_step_bookmark')).toBeInTheDocument();
      expect(screen.getByText('com_ui_canvas_tip')).toBeInTheDocument();
      expect(screen.queryByText('com_ui_canvas_bookmark_again')).not.toBeInTheDocument();
    });

    it('opens the last course and tucks the bookmark into a disclosure', () => {
      localStorage.setItem(
        CANVAS_MEMORY_KEY,
        JSON.stringify({
          courseUrl: 'https://canvas.illinois.edu/courses/350',
          course: 'BADM 350',
          agentId: 'agent_a',
        }),
      );
      setup();
      expect(screen.queryByText('com_ui_canvas_step_bookmark')).not.toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: /com_ui_canvas_open_course/ }).getAttribute('href'),
      ).toBe('https://canvas.illinois.edu/courses/350');
      const summary = screen.getByText('com_ui_canvas_bookmark_again');
      expect(summary.tagName).toBe('SUMMARY');
      const bookmark = screen.getByText('com_ui_canvas_bookmark_label').closest('a');
      expect(bookmark?.closest('details')).toBe(summary.closest('details'));
      expect(bookmark?.getAttribute('href')).toMatch(/^javascript:/);
    });

    it('ignores a remembered address that is not a Canvas course', () => {
      localStorage.setItem(
        CANVAS_MEMORY_KEY,
        JSON.stringify({ courseUrl: 'javascript:alert(1)', course: 'BADM 350' }),
      );
      setup();
      expect(screen.getByText('com_ui_canvas_step_bookmark')).toBeInTheDocument();
    });
  });

  it('Watch opens the captioned walkthrough with its steps, and closing returns to Watch', async () => {
    setup();
    const watch = screen.getByRole('button', { name: 'com_ui_canvas_video_watch_label' });
    fireEvent.click(watch);
    const dialog = await screen.findByRole('dialog', { name: 'com_ui_canvas_video_title' });
    const video = dialog.querySelector('video');
    expect(video).toHaveAttribute('aria-label', 'com_ui_canvas_video_title');
    expect(video).not.toHaveAttribute('autoplay');
    expect(dialog.querySelector('track')).toHaveAttribute('kind', 'captions');
    expect(dialog.querySelector('track')?.getAttribute('src')).toMatch(
      /^\/docs\/videos\/canvas-import\.vtt/,
    );
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(within(dialog).getByRole('button', { name: 'com_ui_canvas_video_close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(watch).toHaveFocus());
  });
});
