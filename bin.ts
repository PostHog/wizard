#!/usr/bin/env node
import { satisfies } from 'semver';
import { ErrorCodes } from '@shared/errors/codes.js';
import { emitWizardError } from '@shared/errors/emit.js';
import { withoutProjectBins } from '@shared/project-bin-path.js';
import { runOptsOut, setTelemetryOptOut } from '@shared/telemetry-opt-out.js';

// Keep in sync with `engines.node` in package.json. npx does not enforce
// engines, so this preflight is the only thing standing between an old Node
// runtime and a cryptic dependency crash (e.g. undici's markAsUncloneable
// TypeError on Node < 22.10).
const NODE_VERSION_RANGE = '>=22.22.0';

if (!satisfies(process.version, NODE_VERSION_RANGE)) {
  // eslint-disable-next-line no-console
  console.log(
    [
      `The PostHog wizard needs a newer version of Node.js to run.`,
      ``,
      `  You have:  ${process.version}`,
      `  You need:  v${NODE_VERSION_RANGE.replace('>=', '')} or later`,
      ``,
      `To update Node.js:`,
      ``,
      `  Download the latest version from https://nodejs.org/en/download`,
      `  Or, if you use nvm, run: nvm install 24 && nvm use 24`,
      ``,
      `Then run the wizard again. Stuck? Email wizard@posthog.com and we'll help.`,
    ].join('\n'),
  );
  emitWizardError({
    code: ErrorCodes.CliNodeVersion,
    message: `Node ${process.version} is below the required range ${NODE_VERSION_RANGE}`,
  });
  process.exit(1);
}

// Before anything can run a command by name, including at import time.
process.env.PATH = withoutProjectBins(process.env.PATH ?? '');
if (process.platform === 'win32') {
  process.env.NoDefaultCurrentDirectoryInExePath = '1';
}

// Before main.ts loads, so nothing its imports capture while loading is sent.
setTelemetryOptOut(runOptsOut(process.argv.slice(2)));

// Loaded dynamically so no dependency is evaluated before the checks above.
// eslint-disable-next-line no-restricted-syntax -- main.ts is bin.ts's own layer.
await import('./main');
