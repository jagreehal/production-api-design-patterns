/** `pnpm contracts`: write the OpenAPI document where autocatalog reads it, and saveCourse's diagram. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { CONTRACT_PATH, MACHINE_PATH, contractText, machineText } from './contract.ts';

writeFileSync(CONTRACT_PATH, contractText());

mkdirSync(dirname(MACHINE_PATH), { recursive: true });

writeFileSync(MACHINE_PATH, machineText());

process.stdout.write(`wrote ${CONTRACT_PATH}\nwrote ${MACHINE_PATH}\n`);
