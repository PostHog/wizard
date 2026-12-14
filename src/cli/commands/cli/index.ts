import { cliAddCommand } from './add';
import type { Command } from '../command';

export const cliCommand: Command = {
  name: 'cli',
  description:
    'Commands that set up hog, the PostHog command line, for coding agents',
  children: [cliAddCommand],
};
