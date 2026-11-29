import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import chalk from 'chalk';
import { parse as parseYaml } from 'yaml';
import {
  normaliseLabelRuleMatch,
  TICKET_LABEL_RULE_KINDS,
  type ExponentialClient,
  type Tag,
  type TicketLabelRule,
  type TicketLabelRuleKind,
} from 'exponential-sdk';
import { getClient, isTRPCError } from '../client/index.js';
import { ExponentialError, handleError } from '../utils/errors.js';
import { resolveWorkspace, resolveWorkspaceId } from '../utils/resolve.js';
import { shouldUseJson } from '../utils/output.js';

interface GlobalOptions {
  json?: boolean;
  pretty?: boolean;
}

export const FORBIDDEN_MESSAGE = 'Only workspace owners and admins can change label rules.';

/** A rule as a person writes it: values may be names, slugs, URLs or ids. */
export interface RuleSpec {
  kind: TicketLabelRuleKind;
  match: string;
  label: string;
}

/** A rule as the server stores it: `match` normalised, the label as an id. */
export interface ResolvedRule {
  kind: TicketLabelRuleKind;
  match: string;
  tagId: string;
  /** For output: the label's name, and the epic or product name. */
  labelName: string;
  matchLabel: string;
}

export interface RulePlan {
  add: ResolvedRule[];
  keep: TicketLabelRule[];
  /** Rules in the workspace but not in the file. `--prune` deletes them. */
  extra: TicketLabelRule[];
}

function parseKind(value: unknown, where: string): TicketLabelRuleKind {
  const kind = String(value ?? '').trim().toUpperCase();
  if (!(TICKET_LABEL_RULE_KINDS as readonly string[]).includes(kind)) {
    throw new Error(`${where}: kind must be one of ${TICKET_LABEL_RULE_KINDS.join(', ')} (got "${String(value ?? '')}").`);
  }
  return kind as TicketLabelRuleKind;
}

/**
 * Read a rules file. It is YAML (or JSON, which is YAML too): either a list
 * of rules, or an object with a `rules` list. Each rule has `kind`, `match`
 * and `label`.
 */
export function parseRulesFile(text: string): RuleSpec[] {
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (error) {
    throw new Error(`The rules file is not valid YAML: ${error instanceof Error ? error.message : String(error)}`);
  }
  const list = Array.isArray(doc) ? doc : (doc as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(list)) {
    throw new Error('The rules file must be a list of rules, or have a `rules:` list.');
  }
  return list.map((entry, index) => {
    const where = `Rule ${index + 1}`;
    if (entry === null || typeof entry !== 'object') {
      throw new Error(`${where}: expected kind, match and label.`);
    }
    const raw = entry as Record<string, unknown>;
    const kind = parseKind(raw.kind, where);
    const match = raw.match === undefined || raw.match === null ? '' : String(raw.match).trim();
    const label = raw.label === undefined || raw.label === null ? '' : String(raw.label).trim();
    if (!match) throw new Error(`${where}: match is missing.`);
    if (!label) throw new Error(`${where}: label is missing.`);
    return { kind, match, label };
  });
}

function pickOne<T extends { id: string }>(
  matches: T[],
  value: string,
  noun: string,
  describe: (item: T) => string,
): T | undefined {
  if (matches.length > 1) {
    throw new Error(
      `${noun} "${value}" is ambiguous: ${matches.map(describe).join(', ')}. Give the id instead.`,
    );
  }
  return matches[0];
}

/**
 * Find a label by id, slug or name (any case) among the workspace's labels
 * and the global ones. Fails when nothing matches or more than one does.
 */
export function findLabel(tags: Tag[], value: string): Tag {
  const describe = (t: Tag) => `${t.name} (${t.id}${t.category ? `, ${t.category}` : ''})`;
  const byId = tags.find((t) => t.id === value);
  if (byId) return byId;
  const bySlug = pickOne(tags.filter((t) => t.slug === value), value, 'Label', describe);
  if (bySlug) return bySlug;
  const lower = value.toLowerCase();
  const byName = pickOne(
    tags.filter((t) => t.name.toLowerCase() === lower || t.slug.toLowerCase() === lower),
    value,
    'Label',
    describe,
  );
  if (byName) return byName;
  throw new Error(
    `Label "${value}" not found in this workspace. Run \`exponential labels list --workspace <slug>\` to see the labels.`,
  );
}

function findByIdOrName<T extends { id: string; name: string }>(
  items: T[],
  value: string,
  noun: string,
): T {
  const byId = items.find((i) => i.id === value);
  if (byId) return byId;
  const lower = value.toLowerCase();
  const byName = pickOne(
    items.filter((i) => i.name.toLowerCase() === lower),
    value,
    noun,
    (i) => `${i.name} (${i.id})`,
  );
  if (byName) return byName;
  throw new Error(`${noun} "${value}" not found in this workspace.`);
}

/** Loads what rules refer to, once, and resolves each rule against it. */
export class RuleResolver {
  private tags?: Promise<Tag[]>;
  private epics?: Promise<Array<{ id: string; name: string }>>;
  private products?: Promise<Array<{ id: string; name: string; slug?: string }>>;

  constructor(
    private client: ExponentialClient,
    private workspaceId: string,
  ) {}

  private loadTags(): Promise<Tag[]> {
    this.tags ??= this.client.labels.list({ workspaceId: this.workspaceId }).then((r) => r.allTags);
    return this.tags;
  }

  private loadEpics() {
    this.epics ??= this.client.epics.list({ workspaceId: this.workspaceId });
    return this.epics;
  }

  private loadProducts() {
    this.products ??= this.client.products.list(this.workspaceId);
    return this.products;
  }

  async resolve(spec: RuleSpec): Promise<ResolvedRule> {
    const tag = findLabel(await this.loadTags(), spec.label);
    let match: string;
    let matchLabel: string;
    if (spec.kind === 'EPIC') {
      const epic = findByIdOrName(await this.loadEpics(), spec.match, 'Epic');
      match = epic.id;
      matchLabel = epic.name;
    } else if (spec.kind === 'PRODUCT') {
      const products = await this.loadProducts();
      const bySlug = products.find((p) => p.slug === spec.match);
      const product = bySlug ?? findByIdOrName(products, spec.match, 'Product');
      match = product.id;
      matchLabel = product.name;
    } else {
      const normalised = normaliseLabelRuleMatch(spec.kind, spec.match);
      if (!normalised) {
        throw new Error(
          spec.kind === 'REPO'
            ? `Repo "${spec.match}" is not owner/name or a GitHub URL.`
            : `"${spec.match}" is not a valid ${spec.kind} match.`,
        );
      }
      match = normalised;
      matchLabel = normalised;
    }
    return { kind: spec.kind, match, tagId: tag.id, labelName: tag.name, matchLabel };
  }
}

function ruleKey(kind: string, match: string, tagId: string): string {
  return `${kind}\u0000${match}\u0000${tagId}`;
}

/**
 * Compare the wanted rules with the workspace's rules. A wanted rule that
 * exists already is kept; the rest are added. Rules the file does not name
 * are `extra`: only `--prune` deletes them. Duplicates in the file count once.
 */
export function planRules(existing: TicketLabelRule[], wanted: ResolvedRule[]): RulePlan {
  // The server stores matches normalised; normalise again so an older or
  // hand-entered row still compares equal.
  const existingKey = (r: TicketLabelRule) =>
    ruleKey(r.kind, normaliseLabelRuleMatch(r.kind, r.match) ?? r.match, r.tag.id);
  const existingByKey = new Map(existing.map((r) => [existingKey(r), r]));
  const wantedKeys = new Set<string>();
  const add: ResolvedRule[] = [];
  const keep: TicketLabelRule[] = [];
  for (const rule of wanted) {
    const key = ruleKey(rule.kind, rule.match, rule.tagId);
    if (wantedKeys.has(key)) continue;
    wantedKeys.add(key);
    const found = existingByKey.get(key);
    if (found) keep.push(found);
    else add.push(rule);
  }
  const extra = existing.filter((r) => !wantedKeys.has(existingKey(r)));
  return { add, keep, extra };
}

/** A FORBIDDEN from the server becomes the one message an admin needs. */
function explainForbidden(error: unknown): unknown {
  if (isTRPCError(error) && error.data?.code === 'FORBIDDEN') {
    return new ExponentialError(
      FORBIDDEN_MESSAGE,
      'FORBIDDEN',
      'Run `exponential auth whoami` to see which account this is.',
    );
  }
  return error;
}

function matchText(rule: { kind: string; match: string; matchLabel?: string | null }): string {
  if ((rule.kind === 'EPIC' || rule.kind === 'PRODUCT') && rule.matchLabel && rule.matchLabel !== rule.match) {
    return `${rule.matchLabel} ${chalk.dim(`(${rule.match})`)}`;
  }
  return rule.match;
}

function printRulesTable(rules: TicketLabelRule[]): void {
  if (rules.length === 0) {
    console.log(chalk.dim('No label rules.'));
    return;
  }
  console.log();
  for (const rule of rules) {
    console.log(
      `  ${chalk.bold(rule.kind.padEnd(7))}  ${matchText(rule)}  ${chalk.cyan('→')} ${rule.tag.name}  ${chalk.dim(rule.id)}`,
    );
  }
  console.log();
}

function ruleJson(rule: ResolvedRule) {
  return {
    kind: rule.kind,
    match: rule.match,
    matchLabel: rule.matchLabel,
    tagId: rule.tagId,
    label: rule.labelName,
  };
}

function savedRuleJson(rule: TicketLabelRule) {
  return {
    id: rule.id,
    kind: rule.kind,
    match: rule.match,
    matchLabel: rule.matchLabel ?? rule.match,
    tagId: rule.tag.id,
    label: rule.tag.name,
  };
}

export function createLabelRulesCommand(): Command {
  const rules = new Command('rules').description(
    'Manage ticket label rules: a rule adds a label to each ticket whose repo, epic, type or product matches. Members can list rules; only owners and admins can change them.',
  );

  rules
    .command('list')
    .description("List a workspace's label rules")
    .option('--workspace <slug|id>', 'Workspace slug or CUID')
    .action(async (options: { workspace?: string }, cmd: Command) => {
      const globalOpts = cmd.optsWithGlobals() as GlobalOptions;
      const useJson = shouldUseJson(globalOpts.json, globalOpts.pretty);
      try {
        const client = getClient();
        const workspaceId = await resolveWorkspaceId(client, options.workspace);
        const list = await client.labels.listRules(workspaceId);
        if (useJson) console.log(JSON.stringify(list.map(savedRuleJson), null, 2));
        else printRulesTable(list);
      } catch (error) {
        handleError(error, useJson);
      }
    });

  rules
    .command('add')
    .description('Add one label rule. Adding a rule that exists does nothing.')
    .option('--workspace <slug|id>', 'Workspace slug or CUID')
    .requiredOption('--kind <kind>', 'REPO, EPIC, TYPE or PRODUCT')
    .requiredOption(
      '--match <value>',
      'REPO: owner/name or a GitHub URL. TYPE: a ticket type. EPIC, PRODUCT: a name or id.',
    )
    .requiredOption('--label <label>', 'Label name, slug or id')
    .action(
      async (
        options: { workspace?: string; kind: string; match: string; label: string },
        cmd: Command,
      ) => {
        const globalOpts = cmd.optsWithGlobals() as GlobalOptions;
        const useJson = shouldUseJson(globalOpts.json, globalOpts.pretty);
        try {
          const client = getClient();
          const workspaceId = await resolveWorkspaceId(client, options.workspace);
          const spec = { kind: parseKind(options.kind, '--kind'), match: options.match, label: options.label };
          const rule = await new RuleResolver(client, workspaceId).resolve(spec);
          const created = await client.labels
            .createRule({ workspaceId, kind: rule.kind, match: rule.match, tagId: rule.tagId })
            .catch((error: unknown) => {
              throw explainForbidden(error);
            });
          if (useJson) {
            console.log(JSON.stringify({ ...savedRuleJson(created), matchLabel: rule.matchLabel }, null, 2));
          } else {
            console.log(chalk.green('\n✓ Label rule saved'));
            console.log(`  ${chalk.bold(rule.kind)}  ${matchText(rule)}  ${chalk.cyan('→')} ${rule.labelName}  ${chalk.dim(created.id)}\n`);
          }
        } catch (error) {
          handleError(explainForbidden(error), useJson);
        }
      },
    );

  rules
    .command('delete')
    .description('Delete a label rule. Tickets keep the labels it added.')
    .requiredOption('--id <id>', 'Rule id (from `labels rules list`)')
    .action(async (options: { id: string }, cmd: Command) => {
      const globalOpts = cmd.optsWithGlobals() as GlobalOptions;
      const useJson = shouldUseJson(globalOpts.json, globalOpts.pretty);
      try {
        const client = getClient();
        const result = await client.labels.deleteRule(options.id);
        if (useJson) console.log(JSON.stringify(result, null, 2));
        else console.log(chalk.green(`\n✓ Label rule ${result.id} deleted\n`));
      } catch (error) {
        handleError(explainForbidden(error), useJson);
      }
    });

  rules
    .command('apply')
    .description(
      "Make a workspace's label rules match a YAML file. Adds missing rules and leaves existing ones. Deletes rules only with --prune.",
    )
    .option('--workspace <slug|id>', 'Workspace slug or CUID')
    .requiredOption('--file <path>', 'YAML file: a list of { kind, match, label }, or a `rules:` list')
    .option('--dry-run', 'Show the changes, and write nothing')
    .option('--prune', 'Also delete rules that are not in the file')
    .action(
      async (
        options: { workspace?: string; file: string; dryRun?: boolean; prune?: boolean },
        cmd: Command,
      ) => {
        const globalOpts = cmd.optsWithGlobals() as GlobalOptions;
        const useJson = shouldUseJson(globalOpts.json, globalOpts.pretty);
        const dryRun = options.dryRun === true;
        const prune = options.prune === true;
        try {
          const specs = parseRulesFile(readFileSync(options.file, 'utf8'));
          const client = getClient();
          const workspace = await resolveWorkspace(client, options.workspace);
          const resolver = new RuleResolver(client, workspace.id);
          // Resolve every rule before writing any, so a typo writes nothing.
          const wanted: ResolvedRule[] = [];
          const problems: string[] = [];
          for (const [index, spec] of specs.entries()) {
            try {
              wanted.push(await resolver.resolve(spec));
            } catch (error) {
              problems.push(`Rule ${index + 1} (${spec.kind} ${spec.match}): ${error instanceof Error ? error.message : String(error)}`);
            }
          }
          if (problems.length > 0) {
            throw new Error(`Nothing was changed. Fix these rules first:\n  ${problems.join('\n  ')}`);
          }

          const existing = await client.labels.listRules(workspace.id);
          const plan = planRules(existing, wanted);
          const toDelete = prune ? plan.extra : [];

          if (!useJson) {
            console.log();
            console.log(
              chalk.bold(`Label rules for ${workspace.slug}`) +
                (dryRun ? chalk.yellow('  (dry run: nothing is written)') : ''),
            );
          }
          const added: ReturnType<typeof savedRuleJson>[] = [];
          const deleted: ReturnType<typeof savedRuleJson>[] = [];
          const verbAdd = dryRun ? 'would add' : 'added';
          const verbDelete = dryRun ? 'would delete' : 'deleted';

          for (const rule of plan.keep) {
            if (!useJson) console.log(`  ${chalk.dim('= in place'.padEnd(13))} ${rule.kind.padEnd(7)} ${matchText(rule)} ${chalk.cyan('→')} ${rule.tag.name}`);
          }
          for (const rule of plan.add) {
            if (!dryRun) {
              const created = await client.labels
                .createRule({ workspaceId: workspace.id, kind: rule.kind, match: rule.match, tagId: rule.tagId })
                .catch((error: unknown) => {
                  throw explainForbidden(error);
                });
              added.push({ ...savedRuleJson(created), matchLabel: rule.matchLabel });
            } else {
              added.push({ id: '', ...ruleJson(rule) });
            }
            if (!useJson) console.log(`  ${chalk.green(`+ ${verbAdd}`.padEnd(13))} ${rule.kind.padEnd(7)} ${matchText(rule)} ${chalk.cyan('→')} ${rule.labelName}`);
          }
          for (const rule of toDelete) {
            if (!dryRun) {
              await client.labels.deleteRule(rule.id).catch((error: unknown) => {
                throw explainForbidden(error);
              });
            }
            deleted.push(savedRuleJson(rule));
            if (!useJson) console.log(`  ${chalk.red(`- ${verbDelete}`.padEnd(13))} ${rule.kind.padEnd(7)} ${matchText(rule)} ${chalk.cyan('→')} ${rule.tag.name}`);
          }
          const notInFile = prune ? [] : plan.extra;
          for (const rule of notInFile) {
            if (!useJson) console.log(`  ${chalk.yellow('! not in file')} ${rule.kind.padEnd(7)} ${matchText(rule)} ${chalk.cyan('→')} ${rule.tag.name} ${chalk.dim('(--prune deletes it)')}`);
          }

          if (useJson) {
            console.log(
              JSON.stringify(
                {
                  workspace: { id: workspace.id, slug: workspace.slug },
                  dryRun,
                  prune,
                  added,
                  kept: plan.keep.map(savedRuleJson),
                  deleted,
                  notInFile: notInFile.map(savedRuleJson),
                },
                null,
                2,
              ),
            );
          } else {
            const parts = [
              `${added.length} ${dryRun ? 'to add' : 'added'}`,
              `${plan.keep.length} in place`,
              `${deleted.length} ${dryRun ? 'to delete' : 'deleted'}`,
            ];
            if (notInFile.length > 0) parts.push(`${notInFile.length} not in file`);
            console.log(`\n${parts.join(', ')}.\n`);
          }
        } catch (error) {
          handleError(explainForbidden(error), useJson);
        }
      },
    );

  return rules;
}
