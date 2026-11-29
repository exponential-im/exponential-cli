import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { MockInstance } from 'vitest';
import type { Tag, TicketLabelRule } from 'exponential-sdk';
import {
  FORBIDDEN_MESSAGE,
  createLabelRulesCommand,
  findLabel,
  parseRulesFile,
  planRules,
  type ResolvedRule,
} from './labelRules.js';
import * as clientModule from '../client/index.js';

vi.mock('../client/index.js', () => ({
  getClient: vi.fn(),
  isTRPCError: (error: unknown) =>
    typeof error === 'object' && error !== null && 'data' in error,
}));

function tag(id: string, name: string, extra: Partial<Tag> = {}): Tag {
  return {
    id,
    name,
    slug: name.toLowerCase().replace(/\s+/g, '-'),
    color: 'avatar-blue',
    description: null,
    category: null,
    isSystem: false,
    workspaceId: 'ws1',
    createdById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  };
}

const TAGS = [
  tag('t-api', 'clear-api'),
  tag('t-bug', 'bug'),
  tag('t-rel', 'Reliability', { category: 'pillar' }),
];

function saved(id: string, kind: TicketLabelRule['kind'], match: string, t: Tag): TicketLabelRule {
  return {
    id,
    kind,
    match,
    createdAt: new Date(),
    matchLabel: match,
    tag: { id: t.id, name: t.name, slug: t.slug, color: t.color, category: t.category, workspaceId: t.workspaceId },
  };
}

describe('parseRulesFile', () => {
  it('reads a rules: list and a bare list', () => {
    const yaml = 'rules:\n  - kind: repo\n    match: O/N\n    label: clear-api\n';
    expect(parseRulesFile(yaml)).toEqual([{ kind: 'REPO', match: 'O/N', label: 'clear-api' }]);
    expect(parseRulesFile('- { kind: TYPE, match: bug, label: bug }')).toEqual([
      { kind: 'TYPE', match: 'bug', label: 'bug' },
    ]);
  });

  it('names the rule that is wrong', () => {
    expect(() => parseRulesFile('- { kind: FOO, match: x, label: y }')).toThrow(/Rule 1: kind must be one of/);
    expect(() => parseRulesFile('- { kind: REPO, label: y }')).toThrow('Rule 1: match is missing.');
    expect(() => parseRulesFile('just: text')).toThrow(/must be a list/);
  });
});

describe('findLabel', () => {
  it('finds a label by id, slug or name in any case', () => {
    expect(findLabel(TAGS, 't-bug').id).toBe('t-bug');
    expect(findLabel(TAGS, 'clear-api').id).toBe('t-api');
    expect(findLabel(TAGS, 'reliability').id).toBe('t-rel');
  });

  it('fails on an unknown or ambiguous name', () => {
    expect(() => findLabel(TAGS, 'nope')).toThrow(/Label "nope" not found/);
    const twins = [...TAGS, tag('t-bug2', 'Bug', { slug: 'bug-2', workspaceId: null })];
    expect(() => findLabel(twins, 'BUG')).toThrow(/ambiguous/);
  });
});

describe('planRules', () => {
  const want = (kind: ResolvedRule['kind'], match: string, tagId: string): ResolvedRule => ({
    kind,
    match,
    tagId,
    labelName: tagId,
    matchLabel: match,
  });

  it('keeps existing rules, adds missing ones and reports the rest as extra', () => {
    const existing = [saved('r1', 'TYPE', 'BUG', TAGS[1]!), saved('r2', 'REPO', 'o/old', TAGS[0]!)];
    const plan = planRules(existing, [
      want('TYPE', 'BUG', 't-bug'),
      want('REPO', 'o/n', 't-api'),
      want('REPO', 'o/n', 't-api'),
    ]);
    expect(plan.keep.map((r) => r.id)).toEqual(['r1']);
    expect(plan.add).toHaveLength(1);
    expect(plan.extra.map((r) => r.id)).toEqual(['r2']);
  });

  it('keeps a stored rule whose match is not normalised', () => {
    const existing = [saved('r1', 'REPO', 'https://github.com/O/N', TAGS[0]!), saved('r2', 'TYPE', 'bug', TAGS[1]!)];
    const plan = planRules(existing, [want('REPO', 'o/n', 't-api'), want('TYPE', 'BUG', 't-bug')]);
    expect(plan.keep.map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(plan.add).toHaveLength(0);
    expect(plan.extra).toHaveLength(0);
  });
});

describe('labels rules apply', () => {
  let exit: MockInstance<typeof process.exit>;
  let log: MockInstance<typeof console.log>;

  function makeClient(existing: TicketLabelRule[]) {
    const calls = {
      listRules: vi.fn().mockResolvedValue(existing),
      createRule: vi.fn().mockImplementation(async (input: { kind: string; match: string; tagId: string }) =>
        saved(`new-${input.match}`, input.kind as TicketLabelRule['kind'], input.match, TAGS.find((t) => t.id === input.tagId)!),
      ),
      deleteRule: vi.fn().mockImplementation(async (id: string) => ({ id })),
    };
    const client = {
      workspaces: { list: vi.fn().mockResolvedValue([{ id: 'ws1', slug: 'clear', name: 'CLEAR' }]) },
      labels: { list: vi.fn().mockResolvedValue({ allTags: TAGS }), ...calls },
      epics: { list: vi.fn().mockResolvedValue([{ id: 'cmepic00000000000000001', name: 'Error reporting you can trust' }]) },
      products: { list: vi.fn().mockResolvedValue([]) },
    };
    vi.mocked(clientModule.getClient).mockReturnValue(
      client as unknown as ReturnType<typeof clientModule.getClient>,
    );
    return calls;
  }

  function rulesFile(text: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'label-rules-'));
    const file = join(dir, 'rules.yaml');
    writeFileSync(file, text);
    return file;
  }

  const FILE = `rules:
  - { kind: REPO, match: "https://github.com/O/N", label: clear-api }
  - { kind: TYPE, match: bug, label: bug }
  - { kind: EPIC, match: Error reporting you can trust, label: Reliability }
`;

  // --json is a global option on the real program; add it to apply here.
  async function apply(...args: string[]) {
    const cmd = createLabelRulesCommand();
    cmd.exitOverride();
    for (const sub of cmd.commands) sub.exitOverride();
    cmd.commands.find((c) => c.name() === 'apply')!.option('--json');
    await cmd.parseAsync(['apply', '--workspace', 'clear', '--json', ...args], { from: 'user' });
  }

  function output(): Record<string, unknown[]> {
    const line = log.mock.calls.map((c) => String(c[0])).find((s) => s.trim().startsWith('{'));
    return JSON.parse(line!) as Record<string, unknown[]>;
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  });

  it('adds missing rules and leaves existing ones', async () => {
    const calls = makeClient([saved('r1', 'TYPE', 'BUG', TAGS[1]!)]);
    await apply('--file', rulesFile(FILE));

    expect(calls.createRule).toHaveBeenCalledTimes(2);
    expect(calls.createRule).toHaveBeenCalledWith({ workspaceId: 'ws1', kind: 'REPO', match: 'o/n', tagId: 't-api' });
    expect(calls.createRule).toHaveBeenCalledWith({
      workspaceId: 'ws1',
      kind: 'EPIC',
      match: 'cmepic00000000000000001',
      tagId: 't-rel',
    });
    expect(calls.deleteRule).not.toHaveBeenCalled();
    const out = output();
    expect(out.added).toHaveLength(2);
    expect(out.kept).toHaveLength(1);
    expect(exit).not.toHaveBeenCalled();
  });

  it('writes nothing with --dry-run', async () => {
    const calls = makeClient([saved('r9', 'REPO', 'o/old', TAGS[0]!)]);
    await apply('--file', rulesFile(FILE), '--dry-run', '--prune');
    expect(calls.createRule).not.toHaveBeenCalled();
    expect(calls.deleteRule).not.toHaveBeenCalled();
    const out = output();
    expect(out.added).toHaveLength(3);
    expect(out.deleted).toHaveLength(1);
  });

  it('deletes rules not in the file only with --prune', async () => {
    const calls = makeClient([saved('r9', 'REPO', 'o/old', TAGS[0]!)]);
    await apply('--file', rulesFile(FILE));
    expect(calls.deleteRule).not.toHaveBeenCalled();
    expect(output().notInFile).toHaveLength(1);

    log.mockClear();
    await apply('--file', rulesFile(FILE), '--prune');
    expect(calls.deleteRule).toHaveBeenCalledWith('r9');
  });

  it('writes nothing when a rule does not resolve', async () => {
    const calls = makeClient([]);
    await apply('--file', rulesFile(`${FILE}  - { kind: REPO, match: o/x, label: nope }\n`));
    expect(calls.listRules).not.toHaveBeenCalled();
    expect(calls.createRule).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
    expect(JSON.stringify(log.mock.calls)).toContain('Rule 4 (REPO o/x)');
  });

  it('explains a 403', async () => {
    const calls = makeClient([]);
    calls.createRule.mockRejectedValue(Object.assign(new Error('FORBIDDEN'), { data: { code: 'FORBIDDEN' } }));
    await apply('--file', rulesFile(FILE));
    expect(exit).toHaveBeenCalledWith(1);
    expect(JSON.stringify(log.mock.calls)).toContain(FORBIDDEN_MESSAGE);
  });

});
