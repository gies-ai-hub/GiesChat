import { useCallback, useEffect, useRef } from 'react';
import { useRecoilValue } from 'recoil';
import { driver } from 'driver.js';
import 'driver.js/dist/driver.css';
import type { Driver, DriveStep, PopoverDOM } from 'driver.js';
import type { TourStepDef } from './steps';
import { TOUR_REPLAY_KEY, TOUR_REPLAY_EVENT, resolveTourSteps } from './steps';
import store from '~/store';
import { useCompleteTourMutation } from '~/data-provider';
import { useAuthContext } from '~/hooks/AuthContext';
import { useLocalize } from '~/hooks';

let startedThisSession = false;

/** Delay before advancing after a click-to-advance step, so the click's own
 *  effect (panel expand, navigation) settles before the next spotlight positions */
const ADVANCE_DELAY_MS = 350;

export const addSecondaryButton = (popover: PopoverDOM, label: string, onClick: () => void) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.className = 'gc-tour-secondary';
  button.onclick = onClick;
  popover.previousButton.insertAdjacentElement('afterend', button);
};

export interface TourOptions {
  onDestroyed?: () => void;
  /**
   * Steps that don't ask for a click only show their control: the page goes inert behind a
   * modal popover, so a highlighted button can't open a dialog or swallow Escape mid-tour.
   */
  passive?: boolean;
  /** Where focus goes when the tour ends; the first visible match wins. */
  returnFocus?: string[];
}

export interface TourHandle {
  destroy: () => void;
}

const DIALOG_POLL_MS = 250;
/** How long a click gets to open a dialog before the tour assumes it opened none. */
const DIALOG_OPEN_GRACE_MS = 1500;

const isShown = (element: Element | null): element is HTMLElement =>
  element instanceof HTMLElement && element.getClientRects().length > 0;

/** Builds and starts a driver.js walkthrough; shared by the chat tour and the dashboard tour. */
export function runTour(
  resolved: TourStepDef[],
  localize: ReturnType<typeof useLocalize>,
  { onDestroyed, passive = false, returnFocus = [] }: TourOptions = {},
): TourHandle {
  let tour: Driver | null = null;
  let pausing = false;
  let pollTimer: number | undefined;
  const root = passive ? document.getElementById('root') : null;

  /** Everything a finished tour does, whether driver.js ended it or the last dialog closed. */
  const finish = () => {
    onDestroyed?.();
    if (returnFocus.length > 0) {
      requestAnimationFrame(() =>
        returnFocus
          .map((selector) => document.querySelector(selector))
          .find(isShown)
          ?.focus(),
      );
    }
  };

  const stopPolling = () => {
    window.clearInterval(pollTimer);
    pollTimer = undefined;
  };

  /**
   * Steps aside while the dialog the click opened is in use, then picks up at the next step.
   * Only visible dialogs count: the builder keeps empty, hidden ones mounted.
   * ponytail: polls every 250 ms; a MutationObserver if that ever feels slow.
   */
  const pauseForDialog = (index: number, isLast: boolean) => {
    pausing = true;
    tour?.destroy();
    const startedAt = Date.now();
    let opened = false;
    pollTimer = window.setInterval(() => {
      const open = Array.from(document.querySelectorAll('[role="dialog"]')).some(isShown);
      opened ||= open;
      if (open || (!opened && Date.now() - startedAt < DIALOG_OPEN_GRACE_MS)) {
        return;
      }
      stopPolling();
      pausing = false;
      if (isLast) {
        finish();
        return;
      }
      tour?.drive(index + 1);
    }, DIALOG_POLL_MS);
  };

  /** driver.js leaves the title as a <header> landmark, the close label in English and focus on ×. */
  const decorate = (popover: PopoverDOM, step: TourStepDef, interactive: boolean) => {
    popover.title.setAttribute('role', 'heading');
    popover.title.setAttribute('aria-level', '2');
    popover.footer.setAttribute('role', 'none');
    popover.closeButton.setAttribute('aria-label', localize('com_ui_close'));
    popover.progress.id = 'gc-tour-progress';
    popover.wrapper.setAttribute('aria-describedby', 'driver-popover-description gc-tour-progress');
    if (passive && !interactive) {
      popover.wrapper.setAttribute('aria-modal', 'true');
    }
    requestAnimationFrame(() => {
      const target = interactive ? document.querySelector(step.selector ?? '') : popover.nextButton;
      if (isShown(target)) {
        target.focus();
      }
    });
  };
  let removeClickListener: (() => void) | null = null;
  const clearClickListener = () => {
    removeClickListener?.();
    removeClickListener = null;
  };

  const steps: DriveStep[] = resolved.map((step, index) => {
    const isLast = index === resolved.length - 1;
    const interactive = step.advanceOnClick === true && step.selector !== undefined;
    const keepsNext = !interactive || step.pauseForDialog === true;
    return {
      element: step.selector,
      ...(passive && {
        disableActiveInteraction: !interactive,
        onHighlightStarted: () => root?.toggleAttribute('inert', !interactive),
      }),
      popover: {
        title: localize(step.titleKey),
        description: interactive
          ? `${localize(step.descKey)}<div class="gc-tour-hint">${localize(step.hintKey ?? 'com_ui_tour_click_hint')}</div>`
          : localize(step.descKey),
        ...(step.selector !== undefined && { side: step.side ?? 'top' }),
        nextBtnText: localize(step.nextKey),
        doneBtnText: localize(step.nextKey),
        ...(!keepsNext && { showButtons: ['previous', 'close'] as const }),
        onPopoverRender: (popover: PopoverDOM) => {
          addSecondaryButton(popover, localize('com_ui_tour_skip'), () => tour?.destroy());
          decorate(popover, step, interactive);
        },
        ...(isLast &&
          keepsNext && {
            onNextClick: () => tour?.destroy(),
            onDoneClick: () => tour?.destroy(),
          }),
      },
      ...(interactive && {
        onHighlighted: (element?: Element) => {
          clearClickListener();
          if (element == null) {
            return;
          }
          const handler = (event: Event) => {
            const target = event.target instanceof Element ? event.target : null;
            if (
              step.clickTargetSelector !== undefined &&
              target?.closest(step.clickTargetSelector) == null
            ) {
              return;
            }
            clearClickListener();
            if (step.pauseForDialog === true) {
              window.setTimeout(() => pauseForDialog(index, isLast), 0);
              return;
            }
            window.setTimeout(() => {
              if (isLast) {
                tour?.destroy();
              } else {
                tour?.moveNext();
              }
            }, ADVANCE_DELAY_MS);
          };
          element.addEventListener('click', handler, { capture: true });
          removeClickListener = () =>
            element.removeEventListener('click', handler, { capture: true });
        },
        onDeselected: () => clearClickListener(),
      }),
    };
  });

  tour = driver({
    steps,
    showProgress: true,
    overlayOpacity: 0.55,
    stagePadding: 6,
    disableActiveInteraction: passive,
    animate: !passive,
    popoverClass: 'gieschat-tour',
    progressText: '{{current}} of {{total}}',
    nextBtnText: localize('com_ui_tour_next'),
    prevBtnText: localize('com_ui_tour_back'),
    doneBtnText: localize('com_ui_tour_done'),
    ...(passive && {
      onHighlighted: (element?: Element) =>
        ['aria-haspopup', 'aria-expanded', 'aria-controls'].forEach((name) =>
          element?.removeAttribute(name),
        ),
    }),
    onDestroyed: () => {
      clearClickListener();
      root?.removeAttribute('inert');
      if (!pausing) {
        finish();
      }
    },
  });
  tour.drive();

  return {
    destroy: () => {
      stopPolling();
      pausing = false;
      if (tour?.isActive() === true) {
        tour.destroy();
      }
    },
  };
}

/** The dashboard's walkthrough: runs only when someone picks Take the tour, never on its own. */
export function useTourOnReplay(steps: TourStepDef[], options?: TourOptions) {
  const localize = useLocalize();
  useEffect(() => {
    let tour: TourHandle | null = null;
    const start = () => {
      tour?.destroy();
      tour = runTour(resolveTourSteps(steps), localize, options);
    };
    window.addEventListener(TOUR_REPLAY_EVENT, start);
    return () => {
      window.removeEventListener(TOUR_REPLAY_EVENT, start);
      tour?.destroy();
    };
  }, [steps, options, localize]);
}

export default function useOnboardingTour() {
  const localize = useLocalize();
  const { user } = useAuthContext();
  const embed = useRecoilValue(store.embed);
  const driverRef = useRef<TourHandle | null>(null);
  const completeTour = useCompleteTourMutation();
  const completeRef = useRef(completeTour.mutate);
  completeRef.current = completeTour.mutate;

  const startTour = useCallback(() => {
    startedThisSession = true;
    sessionStorage.removeItem(TOUR_REPLAY_KEY);
    driverRef.current?.destroy();
    driverRef.current = runTour(resolveTourSteps(), localize, {
      onDestroyed: () => completeRef.current(),
    });
  }, [localize]);

  useEffect(() => {
    if (user == null || embed != null) {
      return;
    }
    const replay = sessionStorage.getItem(TOUR_REPLAY_KEY) === '1';
    if (!replay && (startedThisSession || user.onboardingCompletedAt != null)) {
      return;
    }
    const timeout = setTimeout(() => {
      if (startedThisSession && !replay) {
        return;
      }
      startTour();
    }, 600);
    return () => clearTimeout(timeout);
  }, [user, embed, startTour]);

  useEffect(() => {
    const handler = () => startTour();
    window.addEventListener(TOUR_REPLAY_EVENT, handler);
    return () => {
      window.removeEventListener(TOUR_REPLAY_EVENT, handler);
      driverRef.current?.destroy();
    };
  }, [startTour]);
}
