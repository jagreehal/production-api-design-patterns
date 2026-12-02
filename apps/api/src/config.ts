import { defaultConfigDeps, loadConfig as loadCoreConfig, resolveEnv } from '@catalogue/core';
import type { ConfigDeps, Env, CoreConfig } from '@catalogue/core';
import { serverSchema } from './env.schema.ts';

export type Config = CoreConfig & {
  port: number;
  shutdownDrainMs: number;
  outbox: { publisher: 'none' | 'emitter'; pollMs: number };
};

/**
 * Every setting, resolved once at startup: the core's (database, token keys, with their cross-variable
 * rules), then the server's own. A bad value stops the process before it listens.
 */
export async function loadConfig(env: Env, deps: ConfigDeps = defaultConfigDeps): Promise<Config> {
  const [core, resolved] = await Promise.all([
    loadCoreConfig(env, deps),
    resolveEnv(env, serverSchema, deps),
  ]);

  return {
    ...core,
    port: resolved.PORT,
    shutdownDrainMs: resolved.SHUTDOWN_DRAIN_MS,
    outbox: { publisher: resolved.OUTBOX_PUBLISHER, pollMs: resolved.OUTBOX_POLL_MS },
  };
}
