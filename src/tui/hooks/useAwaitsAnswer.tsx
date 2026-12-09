/**
 * AnswerWaitProvider — collects the inputs on screen that wait for the user.
 *
 * An input that blocks the flow until the user answers (a picker, a
 * confirmation, a text field) calls `useAwaitsAnswer` while it is mounted. The
 * provider reports the most recent one, or null when none is mounted.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  type ReactNode,
} from 'react';
import type { AnswerWait } from '../tui-state.js';

type Report = (id: string, wait: AnswerWait | null) => void;

const AnswerWaitContext = createContext<Report>(() => undefined);

export const AnswerWaitProvider = ({
  onChange,
  children,
}: {
  onChange: (wait: AnswerWait | null) => void;
  children: ReactNode;
}) => {
  const waits = useRef(new Map<string, AnswerWait>());
  const report = useCallback<Report>(
    (id, wait) => {
      if (wait) waits.current.set(id, wait);
      else waits.current.delete(id);
      onChange([...waits.current.values()].at(-1) ?? null);
    },
    [onChange],
  );
  return (
    <AnswerWaitContext.Provider value={report}>
      {children}
    </AnswerWaitContext.Provider>
  );
};

/** Mark the caller as waiting for the user's answer while it is mounted; null waits for nothing. */
export function useAwaitsAnswer(wait: AnswerWait | null): void {
  const report = useContext(AnswerWaitContext);
  const id = useId();
  const kind = wait?.kind;
  const msg = wait?.msg;
  useEffect(() => {
    if (!kind) return;
    report(id, { kind, msg });
    return () => report(id, null);
  }, [report, id, kind, msg]);
}
