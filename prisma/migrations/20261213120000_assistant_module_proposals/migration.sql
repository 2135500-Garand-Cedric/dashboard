BEGIN;

ALTER TABLE "AssistantProposal"
  DROP CONSTRAINT "AssistantProposal_kind_check",
  ADD CONSTRAINT "AssistantProposal_kind_check" CHECK ("kind" IN (
    'task-create', 'task-update', 'task-note', 'notepad-create',
    'task-deadline', 'task-followup', 'task-session', 'event-create', 'event-update',
    'knowledge-create', 'knowledge-update',
    'task-people', 'task-checklist-add', 'task-checklist-check',
    'project-create', 'project-update', 'finance-expense', 'finance-update', 'japanese-add', 'japanese-meaning', 'notepad-edit'
  ));

COMMIT;
