import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

/**
 * The two kinds of token the CLI accepts. Anything else is refused before it
 * is saved, so a wrong paste fails at login and not on the next command.
 *
 * The API keys page makes a 32-character hex key by default (for webhooks).
 * It looks like a token but the API refuses it, which is how a person ended up
 * asking "hex or JWT?" after their JWT expired.
 */
export type TokenKind = 'jwt' | 'agent-key' | 'hex' | 'unknown';

export const DEFAULT_API_URL = 'https://www.exponential.im';
export const AGENT_KEY_PREFIX = 'exp_agent_';

const BASE64URL_PART = '[A-Za-z0-9_-]+';
const JWT_SHAPE = new RegExp(`^${BASE64URL_PART}\\.${BASE64URL_PART}\\.${BASE64URL_PART}$`);
const AGENT_KEY_SHAPE = new RegExp(`^${AGENT_KEY_PREFIX}${BASE64URL_PART}$`);
const HEX_SHAPE = /^[0-9a-f]+$/i;

export function classifyToken(token: string): TokenKind {
  if (AGENT_KEY_SHAPE.test(token)) return 'agent-key';
  if (JWT_SHAPE.test(token)) return 'jwt';
  if (HEX_SHAPE.test(token)) return 'hex';
  return 'unknown';
}

/** The page where a person makes a personal JWT, on the given host. */
export function apiKeysPage(apiUrl: string | undefined): string {
  return `${(apiUrl || DEFAULT_API_URL).replace(/\/+$/, '')}/settings/api-keys`;
}

/** What a person needs to know to get the right token. One line each. */
export function tokenHelpLines(apiUrl: string | undefined): string[] {
  return [
    `Use a personal JWT from ${apiKeysPage(apiUrl)} (choose the type "JWT Token", not "Hex Key").`,
    'A JWT has three parts separated by dots and starts with "eyJ".',
    `An agent uses its own key instead (starts with "${AGENT_KEY_PREFIX}").`,
  ];
}

/** The login command for the given host. It asks for the token, so the token stays out of shell history. */
export function loginCommand(apiUrl: string | undefined): string {
  return `exponential auth login --api-url ${(apiUrl || DEFAULT_API_URL).replace(/\/+$/, '')}`;
}

/** Why a token was refused, or null when its shape is right. Never repeats the token. */
export function tokenShapeProblem(token: string): string | null {
  const kind = classifyToken(token);
  if (kind === 'jwt' || kind === 'agent-key') return null;
  if (token === '') return 'No token was given.';
  if (kind === 'hex') {
    return 'That is a hex key. The CLI cannot sign in with it: it needs a personal JWT or an agent key.';
  }
  return 'That is not a JWT or an agent key.';
}

interface PromptIO {
  input: NodeJS.ReadableStream & { isTTY?: boolean };
  output: NodeJS.WritableStream;
}

/**
 * Ask for a secret on one line and do not show what is typed. The prompt goes
 * to `output` (stderr by default, so stdout stays clean); the typed characters
 * go nowhere. With a pipe on stdin it reads the first line, so
 * `pbpaste | exponential auth login --api-url …` also works.
 */
export function promptHidden(
  question: string,
  io: PromptIO = { input: process.stdin, output: process.stderr },
): Promise<string> {
  const muted = new Writable({ write: (_chunk, _encoding, done) => done() });
  const rl = createInterface({ input: io.input, output: muted, terminal: Boolean(io.input.isTTY) });
  io.output.write(question);

  return new Promise((resolve, reject) => {
    // close() fires 'close' at once, so settle first and let 'close' only
    // cover input that ends with no line at all.
    let settled = false;
    rl.on('line', (line) => {
      settled = true;
      resolve(line.trim());
      rl.close();
      io.output.write('\n');
    });
    rl.on('SIGINT', () => {
      settled = true;
      reject(new Error('Cancelled. Nothing was saved.'));
      rl.close();
      io.output.write('\n');
    });
    rl.on('close', () => {
      if (!settled) resolve('');
    });
  });
}
