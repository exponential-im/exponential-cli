import { ExponentialClient } from 'exponential-sdk';
import { getConfig, isAuthenticated } from '../config/index.js';
import { loginCommand } from '../utils/token.js';

let clientInstance: ExponentialClient | null = null;

export function getClient() {
  if (!isAuthenticated()) {
    throw new Error(`Not authenticated. Run: ${loginCommand(getConfig().apiUrl)} (it asks for a personal JWT), or set EXPONENTIAL_TOKEN`);
  }

  if (clientInstance) {
    return clientInstance;
  }

  const config = getConfig();
  clientInstance = new ExponentialClient({
    token: config.token,
    apiUrl: config.apiUrl,
  });

  return clientInstance;
}

export function resetClient() {
  clientInstance = null;
}

export { isTRPCError, TRPCClientError } from 'exponential-sdk';
