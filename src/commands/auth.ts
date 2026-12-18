import { Command } from 'commander';
import chalk from 'chalk';
import { ExponentialClient } from 'exponential-sdk';
import {
  getConfig,
  setConfig,
  clearConfig,
  isAuthenticated,
  getConfigPath,
  getCredentialSource,
  normalizeApiUrl,
  TOKEN_ENV,
} from '../config/index.js';
import { getClient, resetClient } from '../client/index.js';
import { ExponentialError, handleError } from '../utils/errors.js';
import {
  DEFAULT_API_URL,
  loginCommand,
  promptHidden,
  tokenHelpLines,
  tokenShapeProblem,
} from '../utils/token.js';

function describeSource(): string {
  const source = getCredentialSource();
  if (source === 'env') return `${TOKEN_ENV} environment variable`;
  if (source === 'config') return getConfigPath();
  return '(none)';
}

export function createAuthCommand(): Command {
  const auth = new Command('auth')
    .description('Authentication commands');

  auth
    .command('login')
    .description(`Save the token the CLI signs in with (or set ${TOKEN_ENV} instead)`)
    .option('--token <token>', 'Personal JWT or agent key (exp_agent_...). Leave it out to be asked for it with hidden input, which keeps it out of shell history')
    .requiredOption('--api-url <url>', `API URL (e.g., ${DEFAULT_API_URL})`)
    .addHelpText('after', [
      '',
      'Which token:',
      ...tokenHelpLines(undefined).map((line) => `  ${line}`),
      '  The page is on the host you log in to: <api-url>/settings/api-keys.',
      '  Anything else (for example a hex key) is refused and nothing is saved.',
      '',
      'Example:',
      `  $ ${loginCommand(undefined)}`,
      '  Token: (hidden)',
    ].join('\n'))
    .action(async (options: { token?: string; apiUrl: string }) => {
      let apiUrl: string;
      let token: string;
      // Check the token before anything is saved: a refusal leaves the
      // config as it was.
      try {
        apiUrl = normalizeApiUrl(options.apiUrl);
        if (options.token === undefined) {
          for (const line of tokenHelpLines(apiUrl)) console.error(chalk.gray(line));
          token = await promptHidden('Token (hidden): ');
        } else {
          token = options.token.trim();
        }
        const problem = tokenShapeProblem(token);
        if (problem) {
          throw new ExponentialError(
            `${problem} Nothing was saved.`,
            'INVALID_TOKEN',
            tokenHelpLines(apiUrl).join('\n  '),
          );
        }
      } catch (error) {
        handleError(error);
      }

      try {
        // The token is stored as-is: a JWT and an exp_agent_ key are both
        // opaque here, and expiry is the server's call (tokenExpiry stays unset).
        setConfig({
          token,
          apiUrl,
        });

        // Reset client to use new config
        resetClient();

        // Validate the token just given by trying to list workspaces. Built
        // directly, not via getClient(), which would prefer EXPONENTIAL_TOKEN.
        console.log(chalk.gray('Validating token...'));
        const client = new ExponentialClient({ token, apiUrl });
        await client.workspaces.list();

        console.log(chalk.green('Successfully authenticated!'));
        console.log(chalk.gray(`Config saved to: ${getConfigPath()}`));
        if (getCredentialSource() === 'env') {
          console.log(chalk.yellow(`Note: ${TOKEN_ENV} is set in this shell and overrides the saved token.`));
        }
      } catch (error) {
        // Clear invalid config
        clearConfig();
        handleError(error);
      }
    });

  auth
    .command('logout')
    .description('Remove stored credentials')
    .action(() => {
      clearConfig();
      resetClient();
      console.log(chalk.green('Successfully logged out.'));
      console.log(chalk.gray(`Config cleared from: ${getConfigPath()}`));
      if (getCredentialSource() === 'env') {
        console.log(chalk.yellow(`${TOKEN_ENV} is still set in this shell, so commands keep using it. Unset it to log out fully.`));
      }
    });

  auth
    .command('whoami')
    .description('Show which account the stored token signs in as, and whether it is an agent')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      if (!isAuthenticated()) {
        if (options.json) {
          console.log(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Not authenticated' } }, null, 2));
        } else {
          console.log(chalk.yellow('Not authenticated.'));
          console.log(chalk.gray(`Run: ${loginCommand(getConfig().apiUrl)}`));
          console.log(chalk.gray(`Or set ${TOKEN_ENV} (and EXPONENTIAL_API_URL when nothing is saved).`));
        }
        process.exit(1);
      }

      try {
        const config = getConfig();
        const client = getClient();

        // The account behind the token — an agent's shadow user for an
        // exp_agent_… key — plus the workspaces it can see.
        const [me, workspaces] = await Promise.all([
          client.users.me(),
          client.workspaces.list(),
        ]);
        const workspaceCount = (workspaces as unknown[]).length;

        if (options.json) {
          console.log(JSON.stringify({
            id: me.id,
            name: me.name,
            email: me.email,
            isAgent: me.isAgent,
            agent: me.agent,
            apiUrl: config.apiUrl,
            workspaces: workspaceCount,
            credentialSource: getCredentialSource(),
            configPath: getConfigPath(),
          }, null, 2));
          return;
        }

        console.log(chalk.green('Authenticated'));
        console.log(`Account: ${chalk.bold(me.name ?? '(unnamed)')} ${chalk.gray(`(${me.id})`)}`);
        if (me.email) {
          console.log(chalk.gray(`Email: ${me.email}`));
        }
        if (me.isAgent) {
          const owner = me.agent?.owner.name ?? me.agent?.owner.id ?? 'unknown';
          console.log(`Type: ${chalk.cyan('External agent')} ${chalk.gray(`owned by ${owner}`)}`);
          console.log(chalk.gray('To give this agent a restricted project, add this account on the project\'s Members tab.'));
        } else {
          console.log(`Type: ${chalk.cyan('Person')}`);
        }
        console.log(chalk.gray(`API URL: ${config.apiUrl}`));
        console.log(chalk.gray(`Workspaces: ${workspaceCount}`));
        console.log(chalk.gray(`Token from: ${describeSource()}`));
      } catch (error) {
        handleError(error, options.json);
      }
    });

  auth
    .command('show')
    .description(
      'Print parts of the current credentials. Use --token to print the raw token (for piping into other tools, e.g. `gh secret set EXPONENTIAL_TOKEN < <(exponential auth show --token)`).',
    )
    .option('--token', 'Print the raw token (JWT or agent key) to stdout with no trailing newline')
    .action((options: { token?: boolean }) => {
      const config = getConfig();
      if (options.token) {
        if (!config.token) {
          console.error('Not authenticated. Run `exponential auth login` first.');
          process.exit(1);
        }
        process.stdout.write(config.token);
        return;
      }
      console.log(chalk.bold('\nCredentials'));
      console.log(chalk.gray('─'.repeat(40)));
      console.log(`API URL: ${config.apiUrl || chalk.gray('(not set)')}`);
      console.log(
        `Token: ${config.token ? chalk.gray(`${config.token.substring(0, 20)}...`) : chalk.gray('(not set)')}`,
      );
      console.log(`Token from: ${chalk.gray(describeSource())}`);
      console.log(
        chalk.gray('Use `exponential auth show --token` to print the raw token.'),
      );
      console.log();
    });

  auth
    .command('status')
    .description('Show detailed authentication status')
    .action(() => {
      const config = getConfig();

      console.log(chalk.bold('\nAuthentication Status'));
      console.log(chalk.gray('─'.repeat(40)));
      console.log(`Authenticated: ${isAuthenticated() ? chalk.green('Yes') : chalk.red('No')}`);
      console.log(`API URL: ${config.apiUrl || chalk.gray('(not set)')}`);
      console.log(`Token: ${config.token ? chalk.gray(`${config.token.substring(0, 20)}...`) : chalk.gray('(not set)')}`);
      console.log(`Token from: ${describeSource()}`);
      console.log(`Config Path: ${getConfigPath()}`);
      console.log();
    });

  return auth;
}
