import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createDecisionCommentsCommand } from './decisionComments.js';
import { createDecisionsCommand } from './decisions.js';
import * as clientModule from '../client/index.js';
import * as resolveModule from '../utils/resolve.js';

vi.mock('../client/index.js', () => ({
  getClient: vi.fn(),
  isTRPCError: () => false,
}));

vi.mock('../utils/resolve.js', () => ({
  resolveWorkspaceId: vi.fn().mockResolvedValue('w1'),
  resolveProductId: vi.fn(),
}));

function makeComment(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c1',
    decisionId: 'dec1',
    body: 'hi',
    createdById: 'u1',
    createdAt: new Date('2026-12-10'),
    updatedAt: new Date('2026-12-10'),
    createdBy: { id: 'u1', name: 'Agent', image: null },
    ...overrides,
  };
}

function makeClient() {
  const list = vi.fn().mockResolvedValue([makeComment()]);
  const create = vi.fn().mockImplementation(async (input: Record<string, unknown>) =>
    makeComment({ body: input.body }),
  );
  const update = vi.fn().mockImplementation(async (input: Record<string, unknown>) =>
    makeComment({ body: input.body }),
  );
  const del = vi.fn().mockResolvedValue({ success: true });
  const listMembers = vi.fn().mockResolvedValue([
    {
      id: 'u2',
      name: 'Andi Stanner',
      email: 'andi@example.com',
      mentionSyntax: '@[Andi Stanner](u2)',
    },
  ]);
  const client = {
    decisionComments: { list, create, update, delete: del },
    workspaces: { listMembers },
  };
  vi.mocked(clientModule.getClient).mockReturnValue(
    client as unknown as ReturnType<typeof clientModule.getClient>,
  );
  return { list, create, update, del, listMembers };
}

// Run args as if typed after `decisions comment`.
async function run(args: string[]) {
  const cmd = createDecisionCommentsCommand();
  cmd.exitOverride();
  cmd.commands.forEach((sub) => sub.exitOverride());
  cmd.option('--json');
  await cmd.parseAsync(args, { from: 'user' });
}

describe('decisions comment', () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    log.mockRestore();
    vi.clearAllMocks();
  });

  it('is mounted under `decisions`', () => {
    const comment = createDecisionsCommand().commands.find((c) => c.name() === 'comment');
    expect(comment?.commands.map((c) => c.name()).sort()).toEqual(['add', 'list', 'rm', 'update']);
  });

  it('list sends the workspace and passes a D-label through as typed', async () => {
    const { list } = makeClient();
    await run(['list', '--decision', 'D-0042', '--workspace', 'clear']);
    expect(resolveModule.resolveWorkspaceId).toHaveBeenCalledWith(expect.anything(), 'clear');
    expect(list).toHaveBeenCalledWith({ workspaceId: 'w1', decisionId: 'D-0042' });
  });

  it('list --json prints the shared comment shape, keyed by decisionId', async () => {
    makeClient();
    await run(['--json', 'list', '--decision', 'dec1']);
    const out = JSON.parse(String(log.mock.calls.at(-1)?.[0])) as {
      comments: Record<string, unknown>[];
      total: number;
    };
    expect(out.total).toBe(1);
    expect(out.comments[0]).toMatchObject({
      id: 'c1',
      decisionId: 'dec1',
      authorId: 'u1',
      content: 'hi',
    });
    expect(out.comments[0]).not.toHaveProperty('parentId');
  });

  it('add posts the body to the decision', async () => {
    const { create, listMembers } = makeClient();
    await run(['add', '--decision', 'dec1', '-m', 'Agreed']);
    expect(create).toHaveBeenCalledWith({ workspaceId: 'w1', decisionId: 'dec1', body: 'Agreed' });
    expect(listMembers).not.toHaveBeenCalled();
  });

  it('add --mention expands the handle into mention markup', async () => {
    const { create } = makeClient();
    await run(['add', '--decision', 'dec1', '--mention', 'andi', '-m', '@andi does this hold?']);
    expect(create).toHaveBeenCalledWith({
      workspaceId: 'w1',
      decisionId: 'dec1',
      body: '@[Andi Stanner](u2) does this hold?',
    });
  });

  it('update without --mention needs no workspace', async () => {
    const { update } = makeClient();
    await run(['update', '--comment-id', 'c1', '-m', 'edited']);
    expect(update).toHaveBeenCalledWith({ commentId: 'c1', body: 'edited' });
    expect(resolveModule.resolveWorkspaceId).not.toHaveBeenCalled();
  });

  it('update --mention expands against the given workspace', async () => {
    const { update } = makeClient();
    await run(['update', '--comment-id', 'c1', '--mention', 'andi', '--workspace', 'clear', '-m', 'cc @andi']);
    expect(resolveModule.resolveWorkspaceId).toHaveBeenCalledWith(expect.anything(), 'clear');
    expect(update).toHaveBeenCalledWith({ commentId: 'c1', body: 'cc @[Andi Stanner](u2)' });
  });

  it('rm deletes by comment id', async () => {
    const { del } = makeClient();
    await run(['--json', 'rm', '--comment-id', 'c1']);
    expect(del).toHaveBeenCalledWith('c1');
    expect(JSON.parse(String(log.mock.calls.at(-1)?.[0]))).toEqual({ deleted: true, id: 'c1' });
  });
});
