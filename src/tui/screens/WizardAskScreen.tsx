/**
 * WizardAskScreen — Overlay for the `wizard_ask` MCP tool.
 *
 * Walks the agent's question list one at a time and accumulates answers.
 * When the user submits the last question, the store resolves the
 * pending request and the overlay pops, returning the agent to its run.
 */

import { Box, Text, useInput } from '@tui/ink';
import { PasswordInput, TextInput } from '@inkjs/ui';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import {
  LinkText,
  ModalOverlay,
  PickerMenu,
  extractUrls,
} from '@tui/primitives/index';
import { Colors, Icons } from '@tui/styles';
import { copyToClipboard, openInBrowser } from '@utils/clipboard';
import { useScreenVisible } from '@tui/hooks/useScreenVisible';
import { useKeyBindings } from '@tui/hooks/useKeyBindings';
import type { AskAnswers, AskQuestion } from '@agent/types';

interface WizardAskScreenProps {
  store: WizardStore;
}

/**
 * Key policy for the ask overlay: Esc declines the whole request, everything
 * else is left to the focused input. Extracted so the wiring is unit-testable
 * without a live Ink render (the test suite stubs `useInput` to a no-op).
 */
export function handleAskKey(
  key: { escape?: boolean },
  store: Pick<WizardStore, 'cancelPendingQuestion'>,
): void {
  if (key.escape) store.cancelPendingQuestion();
}

/**
 * What pressing Esc actually does, phrased for the footer hint.
 *
 * Esc declines the *whole* request — {@link WizardStore.cancelPendingQuestion}
 * builds a cancelled answer for every question, so the ones already typed are
 * discarded too. The footer used to label that "skip", which on a multi-question
 * request reads as "skip this field": the warehouse task walks a source's
 * credentials one field at a time, several of them optional, and a user who
 * pressed Esc to pass on an optional field instead threw away the whole source
 * and dropped the agent onto its browser-handoff fallback. Naming the scope
 * costs a few characters and makes the destructive key read as destructive.
 */
export function askEscapeHint(total: number, answered: number): string {
  if (total <= 1) return 'skip';
  if (answered <= 0) return `skip all ${total} questions`;
  return `skip all ${total} questions, discarding the ${answered} you answered`;
}

/**
 * Whether the overlay must mask what the user types for this question.
 *
 * A `sensitive` answer is one the wizard has already promised to treat as a
 * secret: `wizard_ask` vaults it and hands the agent an opaque `secretRef`, so
 * the raw string never enters the model's conversation. Every other boundary
 * guards it the same way — the skip events carry no free text, handoff prose is
 * kept out of telemetry — but the overlay that collects it echoed it back in
 * plain text as it was typed, which is the one place a database password or an
 * API key is read by a person other than its owner: a shared screen, a pairing
 * session, a recorded terminal.
 *
 * `kind` is checked as well as the flag. The tool already rejects `sensitive`
 * on a picker, and a picker has nothing to mask, so this keeps the predicate
 * total over a question rather than relying on that rejection.
 */
export function shouldMaskAnswer(
  question: Pick<AskQuestion, 'kind' | 'sensitive'>,
): boolean {
  return question.kind === 'text' && question.sensitive === true;
}

/**
 * Whether an answer would leave a required question effectively unanswered.
 *
 * The `wizard_ask` schema marks fields `required` (defaulting to true), but the
 * overlay used to submit whatever the input held — so pressing Enter on an empty
 * required credential field sent an empty string on to the agent. A blank host
 * or password is indistinguishable there from a real answer, so the warehouse
 * task ran on it, failed source creation, and dead-ended with no signal that the
 * user had in effect declined. Blocking the empty submit keeps the contract the
 * schema already advertises; Esc stays the way to skip. Optional fields
 * (`required === false`) are never blocked, and pickers always yield a value.
 */
export function isRequiredButEmpty(
  question: Pick<AskQuestion, 'required'>,
  value: string | string[],
): boolean {
  if (question.required === false) return false;
  return Array.isArray(value) ? value.length === 0 : value.trim().length === 0;
}

export const WizardAskScreen = ({ store }: WizardAskScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  const visible = useScreenVisible();
  const pending = store.session.pendingQuestion;

  // Index of the question currently being answered. Resets when a fresh
  // pending request arrives.
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<AskAnswers>({});
  const [lastPendingId, setLastPendingId] = useState<string | null>(null);
  // Set when the user tries to submit an empty required field, cleared once a
  // real answer goes through. Drives the inline "this field is required" nudge.
  const [requiredHint, setRequiredHint] = useState(false);
  // What the user last did with the link, so the overlay can confirm it. The
  // auto-copy below seeds 'copied'; pressing `o`/`c` overrides it.
  const [linkStatus, setLinkStatus] = useState<'idle' | 'copied' | 'opened'>(
    'idle',
  );

  // For rich-link prompts (opt-in programs only) copy a lone URL to the
  // clipboard, so users on terminals without OSC 8 support can still paste it.
  // Only fires when the current question has exactly one URL, to avoid
  // clobbering the clipboard ambiguously. `soleUrl` is the sole effect dep.
  const richLinks = pending?.richLinks ?? false;
  const currentPrompt = pending?.questions[index]?.prompt ?? '';
  const promptUrls = richLinks ? extractUrls(currentPrompt) : [];
  const soleUrl = promptUrls.length === 1 ? promptUrls[0] : null;

  // The `o`/`c` keybinds would steal keystrokes from a free-text answer, so
  // only offer them on picker questions (where the user isn't typing).
  const isTextQuestion = pending?.questions[index]?.kind === 'text';
  const questionIsSecret = pending?.questions[index]?.sensitive;
  const canActOnLink = !!soleUrl && !isTextQuestion;

  // Split the prompt at the link so the o/c hint sits right under it, with
  // trailing text below. Falls back to the whole prompt when there's no
  // single-link split.
  const linkSplitIndex =
    canActOnLink && soleUrl ? currentPrompt.indexOf(soleUrl) : -1;
  const splitLink = soleUrl !== null && linkSplitIndex !== -1;
  const linkEnd = splitLink && soleUrl ? linkSplitIndex + soleUrl.length : 0;
  const promptHead = splitLink
    ? currentPrompt.slice(0, linkEnd)
    : currentPrompt;
  const linkTrailingText = splitLink
    ? currentPrompt.slice(linkEnd).replace(/^\s+/, '')
    : '';

  useEffect(() => {
    setLinkStatus('idle');
    if (!soleUrl || questionIsSecret) return;
    // Seed the clipboard silently for terminals without OSC 8. Status stays
    // 'idle' so the o/c hint shows until the user acts.
    void copyToClipboard(soleUrl);
  }, [soleUrl, questionIsSecret]);

  // Explicit, discoverable link actions. OSC 8 makes the link clickable only on
  // terminals that support it (not macOS Terminal.app), so `o` opens it in the
  // browser directly — the one path that works everywhere — and `c` copies it
  // as a fallback. Both register hints in the bar via useKeyBindings.
  useKeyBindings(
    'wizard-ask-link',
    canActOnLink && soleUrl
      ? [
          {
            match: 'o',
            label: 'o',
            action: 'open in browser',
            handler: () => {
              void openInBrowser(soleUrl).then((ok) => {
                if (ok) setLinkStatus('opened');
              });
            },
          },
          {
            match: 'c',
            label: 'c',
            action: 'copy link',
            handler: () => {
              void copyToClipboard(soleUrl).then((ok) => {
                if (ok) setLinkStatus('copied');
              });
            },
          },
        ]
      : [],
  );

  // Esc declines the whole request. Cancellation is a first-class outcome the
  // ask bridge and the wizard_ask tool already expect (a task treats it as "the
  // user declined" and falls back — e.g. to a browser setup link), so without
  // this a user who can't answer has no exit but typing placeholders or waiting
  // out the multi-minute per-question timeout. Every field comes back cancelled.
  useInput((_input, key) => handleAskKey(key, store));

  if (!pending) return null;

  // Reset accumulator state when the agent opens a new request mid-session.
  if (pending.id !== lastPendingId) {
    setLastPendingId(pending.id);
    setIndex(0);
    setAnswers({});
    setRequiredHint(false);
    return null;
  }

  const question = pending.questions[index];
  if (!question) return null;

  const total = pending.questions.length;
  const progress = total > 1 ? `Question ${index + 1} of ${total}` : null;
  const escapeHint = askEscapeHint(total, index);
  // An optional text field already accepts an empty Enter (see
  // `isRequiredButEmpty`) — it just never said so, leaving Esc as the only
  // visible exit from a question the user did not want to answer.
  const canSkipOne = question.kind === 'text' && question.required === false;

  const submit = (value: string | string[]) => {
    if (!visible || pending !== store.session.pendingQuestion) return;
    // Don't let a required field go through empty — it would reach the agent as
    // a blank answer it can't tell from a real one. Nudge instead; Esc skips.
    if (isRequiredButEmpty(question, value)) {
      setRequiredHint(true);
      return;
    }
    setRequiredHint(false);
    const next: AskAnswers = { ...answers, [question.id]: value };
    if (index + 1 < total) {
      setAnswers(next);
      setIndex(index + 1);
      // The request's timeout is armed per question, and only this screen
      // knows a question was answered — the request itself resolves once, at
      // the end of the walk.
      store.noteAskProgress();
      return;
    }
    store.resolvePendingQuestion(next);
  };

  return (
    <ModalOverlay
      borderColor={Colors.accent}
      title={`${Icons.diamond} ${pending.source}`}
      titleColor={Colors.accent}
      width={72}
    >
      {progress && (
        <Box marginBottom={1}>
          <Text dimColor>{progress}</Text>
        </Box>
      )}
      <Box flexDirection="column">
        {pending.richLinks ? (
          <LinkText text={promptHead} />
        ) : (
          <Text>{question.prompt}</Text>
        )}
      </Box>
      {/* o/c hint until the user acts, then a confirmation. */}
      {canActOnLink && (
        <Box marginTop={1}>
          {linkStatus === 'idle' ? (
            <Text dimColor>
              Press <Text color={Colors.accent}>o</Text> to open it in your
              browser, or <Text color={Colors.accent}>c</Text> to copy the link.
            </Text>
          ) : linkStatus === 'opened' ? (
            <Text color={Colors.success}>
              {Icons.check} Opening the link in your browser…
            </Text>
          ) : (
            <Text color={Colors.success}>
              {Icons.check} Link copied to clipboard. Paste it in your browser.
            </Text>
          )}
        </Box>
      )}
      {/* Prompt text after the link */}
      {linkTrailingText && (
        <Box marginTop={1}>
          <Text>{linkTrailingText}</Text>
        </Box>
      )}
      <Box marginTop={1}>
        {/* `key` forces React to remount the input when the question changes
            so per-question internal state (typed buffer, picker focus) doesn't
            bleed across questions. */}
        <QuestionInput
          key={`${pending.id}:${question.id}`}
          question={question}
          onSubmit={submit}
        />
      </Box>
      {requiredHint && (
        <Box marginTop={1}>
          <Text color={Colors.accent}>
            {Icons.warning} This field is required — type an answer, or press
            ESC to {escapeHint}.
          </Text>
        </Box>
      )}
      {canSkipOne && (
        <Box marginTop={1}>
          <Text dimColor>
            Optional — press <Text color={Colors.accent}>ENTER</Text> on an
            empty answer to skip just this one.
          </Text>
        </Box>
      )}
      <Box marginTop={1}>
        <Text dimColor>
          <Text color={Colors.accent}>ESC</Text> {escapeHint}
        </Text>
      </Box>
    </ModalOverlay>
  );
};

interface QuestionInputProps {
  question: AskQuestion;
  onSubmit: (value: string | string[]) => void;
}

const QuestionInput = ({ question, onSubmit }: QuestionInputProps) => {
  switch (question.kind) {
    case 'single':
      return (
        <PickerMenu<string>
          options={(question.options ?? []).map((o) => ({
            label: o.label,
            value: o.value,
          }))}
          onSelect={(value) => {
            const v = Array.isArray(value) ? value[0] : value;
            onSubmit(v);
          }}
        />
      );

    case 'multi': {
      const multiOptions = (question.options ?? []).map((o) => ({
        label: o.label,
        value: o.value,
        description: o.description,
      }));
      // Add vertical breathing room between options only when at least one
      // carries a description — keeps every description-less multi-select
      // (every other program) spaced exactly as before.
      const hasDescriptions = multiOptions.some((o) => o.description);
      return (
        <PickerMenu<string>
          mode="multi"
          optionMarginBottom={hasDescriptions ? 1 : 0}
          options={multiOptions}
          onSelect={(value) => {
            const v = Array.isArray(value) ? value : [value];
            onSubmit(v);
          }}
        />
      );
    }

    case 'text': {
      const masked = shouldMaskAnswer(question);
      const Input = masked ? PasswordInput : TextInput;
      return (
        // `width="100%"` on both the column and the hint row anchors them to
        // the modal's content width — without it, Ink/Yoga shrinks the column
        // to fit its widest child, so the right-aligned hint walks left/right
        // as the typed text changes width.
        <Box flexDirection="column" width="100%">
          <Input
            placeholder="Type your answer"
            onSubmit={(value) => onSubmit(value)}
          />
          <Box
            marginTop={1}
            width="100%"
            justifyContent={masked ? 'space-between' : 'flex-end'}
          >
            {/* A sensitive answer is vaulted; the agent only gets a secretRef. */}
            {masked && (
              <Text dimColor>
                Hidden as you type. The AI agent never sees it.
              </Text>
            )}
            <Text>
              <Text color={Colors.accent}>ENTER</Text>
              <Text dimColor> submit</Text>
            </Text>
          </Box>
        </Box>
      );
    }
  }
};
