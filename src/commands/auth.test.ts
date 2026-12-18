import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';

const sdk = vi.hoisted(() => ({
  constructedWith: [] as Array<{ token: string; apiUrl: string }>,
  workspacesList: vi.fn(),
}));

vi.mock('exponential-sdk', () => ({
  ExponentialClient: class {
    workspaces = { list: sdk.workspacesList };
    constructor(opts: { token: string; apiUrl: string }) {
      sdk.constructedWith.push(opts);
    }
  },
}));

vi.mock('../config/index.js', () => ({
  TOKEN_ENV: 'EXPONENTIAL_TOKEN',
  getConfig: vi.fn(() => ({ token: 'exp_agent_env', apiUrl: 'https://www.exponential.im' })),
  setConfig: vi.fn(),
  clearConfig: vi.fn(),
  isAuthenticated: vi.fn(() => true),
  getConfigPath: vi.fn(() => '/tmp/exponential-cli/config.json'),
  getCredentialSource: vi.fn(() => 'env'),
  normalizeApiUrl: (url: string) => url.replace(/\/+$/, ''),
}));

const prompt = vi.hoisted(() => ({ promptHidden: vi.fn() }));
vi.mock('../utils/token.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/token.js')>()),
  promptHidden: prompt.promptHidden,
}));

vi.mock('../client/index.js', () => ({
  getClient: vi.fn(),
  resetClient: vi.fn(),
  isTRPCError: () => false,
}));

import { createAuthCommand } from './auth.js';
import * as configModule from '../config/index.js';
import * as clientModule from '../client/index.js';

async function run(...args: string[]) {
  const cmd = createAuthCommand();
  cmd.exitOverride();
  await cmd.parseAsync(['node', 'auth', ...args]);
}

/**
 * thick.marsh: agent keys log in like any token, and with EXPONENTIAL_TOKEN
 * set the CLI says where its credentials come from.
 */
describe('auth with agent keys and EXPONENTIAL_TOKEN', () => {
  let log: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    sdk.constructedWith.length = 0;
    sdk.workspacesList.mockReset().mockResolvedValue([]);
    vi.mocked(configModule.setConfig).mockClear();
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => log.mockRestore());

  it('login stores an agent key as-is and validates THAT key, not the env token', async () => {
    await run('login', '--token', 'exp_agent_new', '--api-url', 'https://www.exponential.im/');

    expect(configModule.setConfig).toHaveBeenCalledWith({
      token: 'exp_agent_new',
      apiUrl: 'https://www.exponential.im',
    });
    // No tokenExpiry is derived from the key.
    expect(vi.mocked(configModule.setConfig).mock.calls[0]![0]).not.toHaveProperty('tokenExpiry');
    expect(sdk.constructedWith).toEqual([{ token: 'exp_agent_new', apiUrl: 'https://www.exponential.im' }]);
    expect(clientModule.getClient).not.toHaveBeenCalled();
    // And warns that the env var still wins in this shell.
    expect(log.mock.calls.flat().join('\n')).toContain('EXPONENTIAL_TOKEN is set');
  });

  it('whoami --json reports the credential source', async () => {
    vi.mocked(clientModule.getClient).mockReturnValue({
      users: {
        me: vi.fn().mockResolvedValue({
          id: 'agent-user',
          name: 'Claude',
          email: null,
          isAgent: true,
          agent: { owner: { id: 'owner', name: 'James' } },
        }),
      },
      workspaces: { list: vi.fn().mockResolvedValue([{}, {}]) },
    } as never);

    await run('whoami', '--json');

    const out = JSON.parse(String(log.mock.calls[0]![0])) as Record<string, unknown>;
    expect(out).toMatchObject({ id: 'agent-user', isAgent: true, credentialSource: 'env', workspaces: 2 });
  });
});

// Shapes only; none of these is a real credential.
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.c2lnbmF0dXJlLXBhcnQ';
const HEX_KEY = '0123456789abcdef0123456789abcdef';

/**
 * A person whose JWT expired had to ask "hex or JWT?". Login now says which
 * token, asks for it with hidden input, and refuses the wrong shape before
 * anything is saved.
 */
describe('auth login checks the token shape', () => {
  let log: ReturnType<typeof vi.spyOn>;
  let err: ReturnType<typeof vi.spyOn>;
  let exit: MockInstance;

  beforeEach(() => {
    sdk.constructedWith.length = 0;
    sdk.workspacesList.mockReset().mockResolvedValue([]);
    vi.mocked(configModule.setConfig).mockClear();
    vi.mocked(configModule.clearConfig).mockClear();
    prompt.promptHidden.mockReset();
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    exit = vi.spyOn(process, 'exit').mockImplementation((() => {
      throw new Error('exit');
    }) as never);
  });
  afterEach(() => {
    log.mockRestore();
    err.mockRestore();
    exit.mockRestore();
  });

  const printed = () => err.mock.calls.map((c) => String(c[0])).join('\n');

  it('saves a JWT given with --token', async () => {
    await run('login', '--token', `${JWT}\n`, '--api-url', 'https://www.exponential.im');

    expect(configModule.setConfig).toHaveBeenCalledWith({ token: JWT, apiUrl: 'https://www.exponential.im' });
    expect(prompt.promptHidden).not.toHaveBeenCalled();
  });

  it('refuses a hex key, says what to use and where, and writes nothing', async () => {
    await expect(run('login', '--token', HEX_KEY, '--api-url', 'http://localhost:3000')).rejects.toThrow('exit');

    expect(exit).toHaveBeenCalledWith(1);
    expect(configModule.setConfig).not.toHaveBeenCalled();
    expect(configModule.clearConfig).not.toHaveBeenCalled();
    expect(sdk.constructedWith).toEqual([]);
    const out = printed();
    expect(out).toContain('hex key');
    expect(out).toContain('Nothing was saved');
    expect(out).toContain('http://localhost:3000/settings/api-keys');
    expect(out).toContain('"eyJ"');
    expect(out).not.toContain(HEX_KEY);
  });

  it('asks for the token with hidden input when --token is left out', async () => {
    prompt.promptHidden.mockResolvedValue(JWT);

    await run('login', '--api-url', 'https://www.exponential.im');

    expect(prompt.promptHidden).toHaveBeenCalledWith('Token (hidden): ');
    // The type and the page are said before the prompt.
    expect(printed()).toContain('https://www.exponential.im/settings/api-keys');
    expect(configModule.setConfig).toHaveBeenCalledWith({ token: JWT, apiUrl: 'https://www.exponential.im' });
  });

  it('refuses an empty answer to the prompt and writes nothing', async () => {
    prompt.promptHidden.mockResolvedValue('');

    await expect(run('login', '--api-url', 'https://www.exponential.im')).rejects.toThrow('exit');

    expect(printed()).toContain('No token was given');
    expect(configModule.setConfig).not.toHaveBeenCalled();
    expect(configModule.clearConfig).not.toHaveBeenCalled();
  });

  it('a cancelled prompt writes nothing', async () => {
    prompt.promptHidden.mockRejectedValue(new Error('Cancelled. Nothing was saved.'));

    await expect(run('login', '--api-url', 'https://www.exponential.im')).rejects.toThrow('exit');

    expect(configModule.setConfig).not.toHaveBeenCalled();
    expect(configModule.clearConfig).not.toHaveBeenCalled();
  });

  it('--help names the token type, the page and the look of a JWT', () => {
    const login = createAuthCommand().commands.find((c) => c.name() === 'login')!;
    let text = '';
    login.configureOutput({ writeOut: (s) => { text += s; } });
    login.outputHelp();
    expect(text).toContain('/settings/api-keys');
    expect(text).toContain('JWT Token');
    expect(text).toContain('"eyJ"');
    expect(text).toContain('hidden input');
  });
});
