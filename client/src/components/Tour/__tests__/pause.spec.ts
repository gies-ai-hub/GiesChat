import { runTour } from '../useOnboardingTour';
import type { TourStepDef } from '../steps';

const show = (el: HTMLElement) => {
  el.getClientRects = () => [{}] as unknown as DOMRectList;
  return el;
};

const steps: TourStepDef[] = [
  {
    id: 'open',
    selector: '#open',
    titleKey: 'com_ui_tour_next',
    descKey: 'com_ui_tour_next',
    nextKey: 'com_ui_tour_next',
    advanceOnClick: true,
    pauseForDialog: true,
  },
  {
    id: 'after',
    titleKey: 'com_ui_tour_done',
    descKey: 'com_ui_tour_done',
    nextKey: 'com_ui_tour_done',
    centered: true,
  },
];

describe('runTour pauseForDialog', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    document.body.innerHTML = '';
  });

  it('steps aside while the opened dialog is visible, then resumes at the next step', () => {
    document.body.innerHTML = '<div id="root"><button id="open">Open</button></div>';
    show(document.getElementById('open') as HTMLElement);
    const tour = runTour(steps, ((key: string) => key) as never, { passive: true });
    jest.advanceTimersByTime(50);
    const popoverTitle = () => document.querySelector('.driver-popover-title')?.textContent;
    expect(popoverTitle()).toBe('com_ui_tour_next');

    (document.getElementById('open') as HTMLElement).click();
    jest.advanceTimersByTime(0);
    expect(document.querySelector('.driver-popover')).toBeNull();

    const dialog = show(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    jest.advanceTimersByTime(2000);
    expect(document.querySelector('.driver-popover')).toBeNull();

    dialog.remove();
    jest.advanceTimersByTime(250);
    expect(popoverTitle()).toBe('com_ui_tour_done');
    tour.destroy();
  });
});
