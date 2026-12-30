import { ErrorCodes, WizardError } from '@shared/errors';

/** A failure of the Go TUI itself, with the way round it. */
export const goTuiError = (message: string): WizardError =>
  new WizardError(
    `${message}\nTo use the Ink TUI instead, pass --tui=ink.`,
    undefined,
    ErrorCodes.InternalUnhandled,
  );
