export interface CodexRestartReminderAction {
  label: string;
  onClick: () => void;
}

export interface CodexRestartReminderPayload {
  summary?: string;
  extraHint?: string;
  secondaryAction?: CodexRestartReminderAction;
}

let currentReminder: CodexRestartReminderPayload | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getCodexRestartReminder(): CodexRestartReminderPayload | null {
  return currentReminder;
}

export function subscribeCodexRestartReminder(
  listener: () => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function openCodexRestartReminder(
  payload: CodexRestartReminderPayload = {},
): void {
  currentReminder = { ...payload };
  notify();
}

export function dismissCodexRestartReminder(): void {
  if (currentReminder === null) return;
  currentReminder = null;
  notify();
}
