import type { CatalogueUser, Core } from '@catalogue/core';

/** Wrong arguments or no sign-in: printed with the usage, exit 2. */
export class UsageError extends Error {}

export type Options = { 'if-match'?: string | undefined; file?: string | undefined };

/** What a command prints: the core's answer on stdout, or its refusal on stderr (exit 1). */
export type Outcome = { refused: boolean; json: object };

/** One command: everything it needs in, its outcome out. */
export type Command = (input: {
  core: Core;
  user: CatalogueUser;
  args: Array<string>;
  options: Options;
}) => Promise<Outcome>;

/** A domain's commands, by name, and its usage lines. */
export type Domain = { usage: string; commands: Record<string, Command> };

/** A command by name. Own keys only, so `catalogue courses constructor` is not Object's. */
export const commandOf = (domain: Domain | undefined, name: string): Command | undefined =>
  domain !== undefined && Object.hasOwn(domain.commands, name) ? domain.commands[name] : undefined;
