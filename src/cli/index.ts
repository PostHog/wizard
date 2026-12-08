/** The CLI's one entry: `main.ts` runs the `wizard` command line through it. */
import { setCommandLine } from '@shared/command-line';
import { getLauncher } from '@shared/launcher';
import {
  argsOptOut,
  envOptsOut,
  setTelemetryOptOut,
} from '@shared/telemetry-opt-out';
import { analytics } from '@utils/analytics';
import { Wizard } from './wizard';
import { collectEnd } from './runners/signals';
import { basicIntegrationCommand } from './commands/basic-integration';
import { mcpCommand } from './commands/mcp';
import { mcpAnalyticsCommand } from './commands/mcp-analytics';
import { replayVisionCommand } from './commands/replay-vision';
import { aiObservabilityCommand } from './commands/ai-observability';
import { metricsCommand } from './commands/metrics';
import { cliCommand } from './commands/cli';
import { auditCommand } from './commands/audit';
import { doctorCommand } from './commands/doctor';
import { migrateCommand } from './commands/migrate';
import { revenueCommand } from './commands/revenue';
import { warehouseCommand } from './commands/warehouse';
import { selfDrivingCommand } from './commands/self-driving';
import { slackCommand } from './commands/slack';
import { uploadSourcemapsCommand } from './commands/upload-sourcemaps';
import { errorTrackingCommand } from './commands/error-tracking';
import { featureFlagsCommand } from './commands/feature-flags';
import { emailCommand } from './commands/email';
import { skillCommand } from './commands/skill';
import { supportCommand } from './commands/support';

export { exitWith } from './runners/signals';

export interface CliOptions {
  /** The launcher's telemetry opt-out, such as hog's `--no-telemetry`. */
  noTelemetry?: boolean;
}

/**
 * Register every command, run the one `args` names, and resolve the code the
 * run ends with. Nothing here exits the process: `main.ts` applies the code.
 */
export function runCli(
  args: readonly string[],
  options: CliOptions = {},
): Promise<number> {
  // Before anything captures, so an error that ends the run early sends nothing either.
  setTelemetryOptOut(
    options.noTelemetry === true || argsOptOut(args) || envOptsOut(process.env),
  );
  // Set on every run, so a run without a launcher never carries the last run's.
  const launcher = getLauncher();
  analytics.setTag('launcher', launcher?.name);
  analytics.setTag('launcher_run_id', launcher?.runId);
  return collectEnd(() => {
    const wizard = buildCli(args);
    setCommandLine(args, wizard.grammar());
    wizard.init();
  });
}

function buildCli(args: readonly string[]): Wizard {
  return Wizard.for(args)
    .use(basicIntegrationCommand)
    .use(mcpCommand)
    .use(mcpAnalyticsCommand)
    .use(replayVisionCommand)
    .use(aiObservabilityCommand)
    .use(metricsCommand)
    .use(cliCommand)
    .use(auditCommand)
    .use(doctorCommand)
    .use(migrateCommand)
    .use(revenueCommand)
    .use(warehouseCommand)
    .use(selfDrivingCommand)
    .use(slackCommand)
    .use(uploadSourcemapsCommand)
    .use(errorTrackingCommand)
    .use(featureFlagsCommand)
    .use(emailCommand)
    .use(supportCommand)
    .use(skillCommand);
}
