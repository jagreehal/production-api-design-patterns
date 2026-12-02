import { fileURLToPath } from 'node:url';
import { analyze, renderMachineJSON } from 'awaitly-analyze';
import { openApiDocument } from './openapi.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

/** Committed, so autocatalog can build docs and diff it in pull requests without running the API. */
export const CONTRACT_PATH = `${ROOT}contracts/openapi.json`;

export const contractText = (): string => `${JSON.stringify(openApiDocument(), null, 2)}\n`;

/** Served by the catalog (brand/public is copied as is); docs/case-study/saving-a-course.md draws it. */
export const MACHINE_PATH = `${ROOT}brand/public/machines/save-course.json`;

/** saveCourse as XState MachineJSON, read from its source by awaitly-analyze. Paths are made relative so CI writes the same bytes. */
export const machineText = (): string =>
  `${JSON.stringify(renderMachineJSON(analyze(`${REPO}packages/core/src/courses/save-course.ts`).single()), null, 2)}\n`.replaceAll(
    REPO,
    '',
  );
