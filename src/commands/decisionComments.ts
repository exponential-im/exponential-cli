import { Command } from 'commander';
import { getClient } from '../client/index.js';
import { handleError } from '../utils/errors.js';
import { resolveWorkspaceId } from '../utils/resolve.js';
import {
  applyMentions,
  collectMention,
  MENTION_OPTION_DESCRIPTION,
} from '../utils/mentions.js';
import {
  shouldUseJson,
  outputCommentJson,
  outputCommentPretty,
  outputCommentsJson,
  outputCommentsPretty,
} from '../utils/output.js';

interface GlobalOptions {
  json?: boolean;
  pretty?: boolean;
}

const DECISION_OPTION_DESCRIPTION = 'Decision id or label (D-0042)';
const WORKSPACE_OPTION_DESCRIPTION =
  'Workspace the decision is in (defaults to your default workspace)';

/**
 * `exponential decisions comment …` — the discussion on a decision: one flat
 * thread under the record, with no replies and no anchored threads. Whoever
 * can read a decision can comment on it; editing and deleting are author-only.
 *
 * The server takes the decision as a row id or a `D-0042` label, so the ref
 * goes through as typed. That also reaches a draft by its id, which the
 * label lookup behind `decisions get` cannot.
 */
export function createDecisionCommentsCommand(): Command {
  const comment = new Command('comment').description(
    'Read and post comments on a decision. Mention teammates with --mention.',
  );

  comment
    .command('list')
    .description('List comments on a decision, oldest first')
    .requiredOption('--decision <id>', DECISION_OPTION_DESCRIPTION)
    .option('--workspace <slug|id>', WORKSPACE_OPTION_DESCRIPTION)
    .action(async (options: { decision: string; workspace?: string }, cmd: Command) => {
      const globalOpts = cmd.optsWithGlobals() as GlobalOptions;
      const useJson = shouldUseJson(globalOpts.json, globalOpts.pretty);
      try {
        const client = getClient();
        const workspaceId = await resolveWorkspaceId(client, options.workspace);
        const comments = await client.decisionComments.list({
          workspaceId,
          decisionId: options.decision,
        });
        if (useJson) outputCommentsJson(comments);
        else outputCommentsPretty(comments);
      } catch (error) {
        handleError(error, useJson);
      }
    });

  comment
    .command('add')
    .description('Add a comment to a decision')
    .requiredOption('--decision <id>', DECISION_OPTION_DESCRIPTION)
    .requiredOption('-m, --message <text>', 'Comment body (markdown supported)')
    .option('--mention <name>', MENTION_OPTION_DESCRIPTION, collectMention, [])
    .option('--workspace <slug|id>', WORKSPACE_OPTION_DESCRIPTION)
    .action(
      async (
        options: {
          decision: string;
          message: string;
          mention: string[];
          workspace?: string;
        },
        cmd: Command,
      ) => {
        const globalOpts = cmd.optsWithGlobals() as GlobalOptions;
        const useJson = shouldUseJson(globalOpts.json, globalOpts.pretty);
        try {
          const client = getClient();
          const workspaceId = await resolveWorkspaceId(client, options.workspace);
          const body =
            options.mention.length > 0
              ? await applyMentions(client, workspaceId, options.message, options.mention)
              : options.message;

          const created = await client.decisionComments.create({
            workspaceId,
            decisionId: options.decision,
            body,
          });
          if (useJson) {
            outputCommentJson(created);
          } else {
            console.log('\n✓ Comment added');
            outputCommentPretty(created);
          }
        } catch (error) {
          handleError(error, useJson);
        }
      },
    );

  comment
    .command('update')
    .description('Update one of your own comments')
    .requiredOption('--comment-id <id>', 'Comment ID')
    .requiredOption('-m, --message <text>', 'New comment body')
    .option('--mention <name>', MENTION_OPTION_DESCRIPTION, collectMention, [])
    .option(
      '--workspace <slug|id>',
      'Workspace used to resolve --mention (defaults to your default workspace)',
    )
    .action(
      async (
        options: {
          commentId: string;
          message: string;
          mention: string[];
          workspace?: string;
        },
        cmd: Command,
      ) => {
        const globalOpts = cmd.optsWithGlobals() as GlobalOptions;
        const useJson = shouldUseJson(globalOpts.json, globalOpts.pretty);
        try {
          const client = getClient();
          // Only a mention needs a workspace here: the comment id names the
          // decision, so a plain edit works with no default workspace set.
          const body =
            options.mention.length > 0
              ? await applyMentions(
                  client,
                  await resolveWorkspaceId(client, options.workspace),
                  options.message,
                  options.mention,
                )
              : options.message;

          const updated = await client.decisionComments.update({
            commentId: options.commentId,
            body,
          });
          if (useJson) {
            outputCommentJson(updated);
          } else {
            console.log('\n✓ Comment updated');
            outputCommentPretty(updated);
          }
        } catch (error) {
          handleError(error, useJson);
        }
      },
    );

  comment
    .command('rm')
    .description('Delete one of your own comments')
    .requiredOption('--comment-id <id>', 'Comment ID')
    .action(async (options: { commentId: string }, cmd: Command) => {
      const globalOpts = cmd.optsWithGlobals() as GlobalOptions;
      const useJson = shouldUseJson(globalOpts.json, globalOpts.pretty);
      try {
        const client = getClient();
        await client.decisionComments.delete(options.commentId);
        if (useJson) {
          console.log(JSON.stringify({ deleted: true, id: options.commentId }, null, 2));
        } else {
          console.log('✓ Comment deleted');
        }
      } catch (error) {
        handleError(error, useJson);
      }
    });

  return comment;
}
