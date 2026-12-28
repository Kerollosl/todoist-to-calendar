// Every selector for Todoist's page, in one place. Todoist changes its page now and
// then: when something here stops working, start with this list. A selector that
// no longer matches turns its feature off; nothing guesses.
// Checked on the live page 2026-12-28 (board view): task, selectedTask,
// selectionToolbar, clearSelection, labelsButton, taskList, boardSection, sidebarMenu.
export const TODOIST = {
  /** A task card or row. Its ID, the API's own, is in data-item-id and in id="task-…". */
  task: '.board_task, [data-testid="task-card"], [data-selection-id]',
  selectedTask: '.board_task[aria-selected="true"], [data-testid="task-card"][aria-selected="true"], [data-selection-id][aria-selected="true"]',
  /** The dark bar with "3 selected". */
  selectionToolbar: '[data-testid="multi-select-toolbar"]',
  clearSelection: '[data-action-hint="multi-select-toolbar-close"]',
  labelsButton: '[data-action-hint="multi-select-toolbar-label-picker"]',
  taskList: '[data-testid="board-task-list"]',
  taskTitle: [".board_task_details__content__inner_content", ".task_content", '[class*="inner_content"]'],
  taskDescription: [".board_task_details__description", '[class*="task_description"]', '[class*="description"]'],
  sidebarMenu: "#top-menu",
  boardSection: '[data-testid="board-section"]',
  boardSectionTitle: ".board_section__title",
  sectionForm: '[data-testid="section-form"]',
  sectionNameInput: '[data-testid="section-form"] input[name="section_name"]',
  dragScrollTarget: "[data-drag-scroll-target]",
  addSectionButton: ".board_add_section_trigger__container button",
} as const;

/** Todoist's own opt-out: clicks inside an element that has it leave the selection alone. */
export const KEEPS_SELECTION = "data-selection-clear-disabled";
