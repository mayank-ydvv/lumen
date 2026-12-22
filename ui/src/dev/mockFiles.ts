/** Claude Code's own files for the browser, kept in memory. */
import type { AgentFile, AgentFileSeen, Edit, Kind, Pair, RuleList, Scope } from '../ipc/agent';

export const FOLDER = '/Users/you/projects/lumen';
export const refuse = (code: string, message: string): never => {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the core sends
  throw { code, message };
};

export const files = new Map<string, string>([
  ['CLAUDE.md', '# Lumen\n\nUse **pnpm**, not npm.\n\n- Run the tests first\n'],
  [
    '.claude/settings.json',
    JSON.stringify(
      {
        model: 'opus',
        permissions: { allow: ['Bash(pnpm test *)'], ask: ['Bash(git push *)'] },
        hooks: {
          PostToolUse: [
            {
              matcher: 'Edit|Write',
              hooks: [{ type: 'command', command: 'pnpm prettier --write .' }],
            },
          ],
        },
      },
      null,
      2,
    ),
  ],
  [
    '.mcp.json',
    JSON.stringify(
      {
        mcpServers: {
          docs: { command: 'npx', args: ['-y', 'docs-server'], env: { DOCS_KEY: 'hunter2' } },
        },
      },
      null,
      2,
    ),
  ],
]);

const fileName = (kind: Kind, scope: Scope): string => {
  if (kind === 'instructions') {
    return { you: '~/.claude/CLAUDE.md', project: 'CLAUDE.md', private: 'CLAUDE.local.md' }[scope];
  }
  if (kind === 'servers') return scope === 'project' ? '.mcp.json' : `~/.claude.json (${scope})`;
  const names = { you: '~/.claude/', project: '.claude/', private: '.claude/' };
  return `${names[scope]}settings${scope === 'private' ? '.local' : ''}.json`;
};

interface Settings {
  permissions?: Partial<Record<RuleList, string[]>>;
  hooks?: Record<string, { matcher?: string; hooks: { type: string; command: string }[] }[]>;
  mcpServers?: Record<
    string,
    {
      type?: string;
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      url?: string;
      headers?: Record<string, string>;
    }
  >;
}

const pairsOf = (of: Record<string, string> = {}): Pair[] =>
  Object.entries(of).map(([name, value]) => ({ name, value }));
const objectOf = (pairs: readonly Pair[]): Record<string, string> =>
  Object.fromEntries(pairs.map((p) => [p.name, p.value]));

function readFile(kind: Kind, scope: Scope): AgentFile {
  const name = fileName(kind, scope);
  const text = files.get(name) ?? null;
  const editable = kind !== 'servers' || scope === 'project';
  let form: AgentFile['form'] = null;
  let problem: string | null = null;
  if (kind !== 'instructions') {
    try {
      const all = JSON.parse(text ?? '{}') as Settings;
      form = {
        rules: (['deny', 'ask', 'allow'] as const).flatMap((list) =>
          (all.permissions?.[list] ?? []).map((rule) => ({ list, rule })),
        ),
        hooks: Object.entries(all.hooks ?? {}).flatMap(([event, groups]) =>
          groups.flatMap((g, group) =>
            g.hooks.map((h, index) => ({
              event,
              matcher: g.matcher ?? '',
              command: h.command,
              group,
              index,
              secret: false,
            })),
          ),
        ),
        servers: Object.entries(all.mcpServers ?? {}).map(([name, s]) => ({
          name,
          server:
            s.url === undefined
              ? {
                  type: 'program',
                  command: s.command ?? '',
                  args: s.args ?? [],
                  env: pairsOf(s.env),
                }
              : {
                  type: 'address',
                  transport: s.type ?? 'http',
                  url: s.url,
                  headers: pairsOf(s.headers),
                },
          more: false,
          secret: false,
        })),
      };
    } catch (err) {
      problem = `This isn’t valid JSON: ${String(err)}`;
    }
  }
  return {
    path: name.startsWith('~') ? name.replace('~', '/Users/you') : `${FOLDER}/${name}`,
    text: editable ? text : null,
    stamp: text,
    form,
    problem,
    secret: text?.includes('hunter2') === true,
    editable,
  };
}

function editFile(text: string, edit: Edit): string {
  const all = JSON.parse(text) as Settings;
  if (edit.type === 'addRule') {
    const lists = (all.permissions ??= {});
    (lists[edit.list] ??= []).push(edit.rule);
  } else if (edit.type === 'removeRule') {
    const lists = (all.permissions ??= {});
    lists[edit.list] = lists[edit.list]?.filter((r) => r !== edit.rule) ?? [];
  } else if (edit.type === 'addHook') {
    const { event, matcher, command } = edit;
    ((all.hooks ??= {})[event] ??= []).push({ matcher, hooks: [{ type: 'command', command }] });
  } else if (edit.type === 'removeHook') {
    all.hooks?.[edit.event]?.splice(edit.group, 1);
  } else if (edit.type === 'setServer') {
    const s = edit.server;
    (all.mcpServers ??= {})[edit.name] =
      s.type === 'program'
        ? { command: s.command, args: s.args, env: objectOf(s.env) }
        : { type: s.transport, url: s.url, headers: objectOf(s.headers) };
  } else {
    all.mcpServers = Object.fromEntries(
      Object.entries(all.mcpServers ?? {}).filter(([name]) => name !== edit.name),
    );
  }
  return JSON.stringify(all, null, 2);
}

/** Answers the `agent_file*` commands. */
export function mockFiles(cmd: string, a: Record<string, unknown>): AgentFile {
  if (cmd === 'agent_file') return readFile(a.kind as Kind, a.scope as Scope);
  const { kind, scope, stamp } = a.seen as AgentFileSeen;
  const name = fileName(kind, scope);
  if ((files.get(name) ?? null) !== stamp) {
    const message = 'Another program changed this file in the meantime. Nothing was saved.';
    refuse('agent_file_changed', message);
  }
  if (cmd === 'agent_file_edit') files.set(name, editFile(stamp ?? '{}', a.edit as Edit));
  else {
    const text = a.text as string;
    if (kind !== 'instructions') {
      try {
        JSON.parse(text);
      } catch {
        refuse('agent_file', 'This isn’t valid JSON: expected value at line 1 column 1.');
      }
    }
    files.set(name, text);
  }
  return readFile(kind, scope);
}
