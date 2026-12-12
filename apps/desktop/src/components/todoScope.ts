export interface TodoScopeItem {
  label: string;
  value: string;
}

export function scopedTodoKey(todo: { projectRoot: string; id: string }): string {
  return JSON.stringify([todo.projectRoot, todo.id]);
}

// Retain a removed workspace's identity in the draft until its author picks a new one.
export function restoredTodoScope(saved: unknown, initial: string): string {
  if (saved === undefined) return initial;
  return typeof saved === 'string' ? saved : '';
}

export function availableTodoScope(value: unknown, scopes: readonly TodoScopeItem[]): value is string {
  return typeof value === 'string' && !!value && scopes.some(scope => scope.value === value);
}
