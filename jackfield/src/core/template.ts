const TAG = /\{\{\s*([\w.-]+)\s*\}\}/g;

/** Names used in a template, e.g. ["input", "nodes.writer"]. */
export const refs = (template: string) => [...new Set([...template.matchAll(TAG)].map((m) => m[1]!))];

/** Unknown names are left as written, so a typo is visible in the output instead of silently blank. */
export const render = (template: string, scope: Record<string, string>) =>
  template.replace(TAG, (raw, name: string) => (Object.hasOwn(scope, name) ? scope[name]! : raw));
