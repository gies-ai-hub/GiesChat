import type { TourStepDef, TourOptions } from '~/components/Tour';

export const ADMIN_TOUR_OPTIONS: TourOptions = {
  passive: true,
  returnFocus: ['[data-testid="nav-more-button"]', '#admin-dashboard-heading'],
};

/** Steps whose control isn't on screen (no agents yet, not an admin, an agent selected) are skipped. */
export const ADMIN_TOUR_STEPS: TourStepDef[] = [
  {
    id: 'admin-welcome',
    titleKey: 'com_ui_admin_tour_welcome_title',
    descKey: 'com_ui_admin_tour_welcome_desc',
    nextKey: 'com_ui_tour_next',
    centered: true,
  },
  {
    id: 'admin-views',
    selector: '[data-tour="admin-views"]',
    titleKey: 'com_ui_admin_tour_views_title',
    descKey: 'com_ui_admin_tour_views_desc',
    nextKey: 'com_ui_tour_next',
  },
  {
    id: 'admin-filters',
    selector: '[data-tour="admin-filters"]',
    titleKey: 'com_ui_admin_tour_filters_title',
    descKey: 'com_ui_admin_tour_filters_desc',
    nextKey: 'com_ui_tour_next',
  },
  {
    id: 'admin-weekly-email',
    selector: '[data-tour="admin-weekly-email"]',
    advanceOnClick: true,
    pauseForDialog: true,
    hintKey: 'com_ui_admin_tour_open_hint',
    titleKey: 'com_ui_admin_tour_weekly_title',
    descKey: 'com_ui_admin_tour_weekly_desc',
    nextKey: 'com_ui_tour_next',
  },
  {
    id: 'admin-open-in-chat',
    selector: '[data-tour="admin-open-in-chat"]',
    titleKey: 'com_ui_admin_tour_open_title',
    descKey: 'com_ui_admin_tour_open_desc',
    nextKey: 'com_ui_tour_next',
  },
  {
    id: 'admin-build-agent',
    selector: '[data-tour="admin-build-agent"]',
    advanceOnClick: true,
    pauseForDialog: true,
    hintKey: 'com_ui_admin_tour_open_hint',
    titleKey: 'com_ui_admin_tour_build_title',
    descKey: 'com_ui_admin_tour_build_desc',
    nextKey: 'com_ui_tour_next',
  },
  {
    id: 'admin-analytics',
    selector: '[data-tour="admin-analytics"]',
    titleKey: 'com_ui_admin_tour_analytics_title',
    descKey: 'com_ui_admin_tour_analytics_desc',
    nextKey: 'com_ui_tour_next',
  },
  {
    id: 'admin-agents',
    selector: '[data-tour="admin-agent-cards"]',
    fallbackSelector: '[data-tour="admin-agent-table"]',
    titleKey: 'com_ui_admin_tour_agents_title',
    descKey: 'com_ui_admin_tour_agents_desc',
    nextKey: 'com_ui_tour_next',
  },
  {
    id: 'admin-agent-actions',
    /** A card's icons only appear on hover, so only a table row is worth showing. */
    selector: '[data-tour="admin-agent-table"] [data-tour="admin-agent-actions"]',
    titleKey: 'com_ui_admin_tour_actions_title',
    descKey: 'com_ui_admin_tour_actions_desc',
    nextKey: 'com_ui_tour_next',
  },
  {
    id: 'admin-embed',
    selector: '[data-tour="admin-agent-table"] [data-tour="admin-embed"]',
    titleKey: 'com_ui_admin_tour_embed_title',
    descKey: 'com_ui_admin_tour_embed_desc',
    nextKey: 'com_ui_tour_next',
    advanceOnClick: true,
    pauseForDialog: true,
    hintKey: 'com_ui_admin_tour_open_hint',
  },
  {
    id: 'admin-students',
    selector: '[data-tour="admin-students"]',
    titleKey: 'com_ui_admin_tour_students_title',
    descKey: 'com_ui_admin_tour_students_desc',
    nextKey: 'com_ui_tour_next',
  },
  {
    id: 'report-issue',
    selector: '[data-tour="report-issue"]',
    side: 'bottom',
    advanceOnClick: true,
    pauseForDialog: true,
    hintKey: 'com_ui_admin_tour_open_hint',
    titleKey: 'com_ui_tour_report_title',
    descKey: 'com_ui_tour_report_desc',
    nextKey: 'com_ui_done',
  },
];
