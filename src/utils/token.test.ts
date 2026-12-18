import { describe, it, expect } from 'vitest';
import { PassThrough } from 'node:stream';
import {
  apiKeysPage,
  classifyToken,
  loginCommand,
  promptHidden,
  tokenHelpLines,
  tokenShapeProblem,
} from './token.js';

// Shapes only; none of these is a real credential.
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.c2lnbmF0dXJlLXBhcnQ';
const AGENT_KEY = 'exp_agent_Zm9vYmFyYmF6cXV4LWZvb2Jhcg';
const HEX_KEY = '0123456789abcdef0123456789abcdef';

describe('classifyToken', () => {
  it('accepts a JWT: three base64url parts', () => {
    expect(classifyToken(JWT)).toBe('jwt');
    expect(tokenShapeProblem(JWT)).toBeNull();
  });

  it('accepts an external-agent key', () => {
    expect(classifyToken(AGENT_KEY)).toBe('agent-key');
    expect(tokenShapeProblem(AGENT_KEY)).toBeNull();
  });

  it('refuses a hex key and says it is one', () => {
    expect(classifyToken(HEX_KEY)).toBe('hex');
    expect(tokenShapeProblem(HEX_KEY)).toContain('hex key');
  });

  it('refuses other shapes without repeating the token', () => {
    for (const bad of ['eyJabc.def', 'a.b.c.d', 'exp_agent_', 'Bearer ' + JWT, 'not a token']) {
      expect(classifyToken(bad)).toBe('unknown');
      const problem = tokenShapeProblem(bad);
      expect(problem).toBe('That is not a JWT or an agent key.');
    }
    expect(tokenShapeProblem('')).toBe('No token was given.');
  });
});

describe('token help', () => {
  it('names the page on the configured host, the JWT look and the command', () => {
    expect(apiKeysPage('http://localhost:3000/')).toBe('http://localhost:3000/settings/api-keys');
    expect(apiKeysPage(undefined)).toBe('https://www.exponential.im/settings/api-keys');
    const help = tokenHelpLines('https://staging.example.test').join('\n');
    expect(help).toContain('https://staging.example.test/settings/api-keys');
    expect(help).toContain('three parts separated by dots');
    expect(help).toContain('"eyJ"');
    expect(loginCommand('https://staging.example.test')).toBe(
      'exponential auth login --api-url https://staging.example.test',
    );
  });
});

function fakeTerminal() {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => input });
  const output = new PassThrough();
  let printed = '';
  output.on('data', (chunk: Buffer) => {
    printed += chunk.toString();
  });
  return { input, output, printed: () => printed };
}

describe('promptHidden', () => {
  it('shows the question and never echoes what is typed in a terminal', async () => {
    const term = fakeTerminal();
    const answer = promptHidden('Token (hidden): ', term);
    term.input.write(`${JWT}\r`);

    await expect(answer).resolves.toBe(JWT);
    expect(term.printed()).toContain('Token (hidden): ');
    expect(term.printed()).not.toContain(JWT);
    expect(term.printed()).not.toContain('eyJ');
  });

  it('reads the first line from a pipe and trims it', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const answer = promptHidden('Token: ', { input, output });
    input.end(`  ${AGENT_KEY}  \nsecond line\n`);

    await expect(answer).resolves.toBe(AGENT_KEY);
  });

  it('gives an empty answer when the input ends with nothing', async () => {
    const input = new PassThrough();
    const answer = promptHidden('Token: ', { input, output: new PassThrough() });
    input.end();

    await expect(answer).resolves.toBe('');
  });

  it('cancels on Ctrl-C', async () => {
    const term = fakeTerminal();
    const answer = promptHidden('Token: ', term);
    term.input.write('\x03');

    await expect(answer).rejects.toThrow('Cancelled. Nothing was saved.');
  });
});
