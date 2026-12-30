/** Draws a `ScreenSource` with Ink: its text, its picker and its keys. In a short window the gaps give way before the text does. */

import { Box, Text, useInput } from 'ink';
import { Spinner } from '@inkjs/ui';
import { useEffect, useSyncExternalStore } from 'react';
import { PickerMenu } from '@tui/primitives/index';
import { Colors } from '@tui/styles';
import { useKeyBindings, KeyMatch } from '@tui/hooks/useKeyBindings';
import type { Block, ScreenSource, Span } from '@tui/screen-view';

const isSpinner = (span: Span): span is { spinner: true } => 'spinner' in span;

export const SourceScreen = ({ source }: { source: ScreenSource }) => {
  useSyncExternalStore(source.subscribe, source.snapshot);
  useEffect(() => source.start(), [source]);
  const { id, blocks, keys } = source.view();

  useKeyBindings(
    'source-screen',
    keys.flatMap(({ key, action, hint }) =>
      key === 'escape' && hint
        ? [
            {
              match: KeyMatch.Escape,
              label: 'esc',
              action: hint,
              handler: () => source.act(action, []),
            },
          ]
        : [],
    ),
  );
  // Always mounted, so stdin stays active from the start: Windows cmd.exe drops
  // the first key pressed after a gap with no listener.
  useInput((_input, key) => {
    const enter = keys.find((k) => k.key === 'enter');
    if (enter && key.return) source.act(enter.action, []);
  });

  return (
    <Box flexDirection="column" flexGrow={1}>
      {blocks.map((block, i) => (
        <BlockView
          key={block.type === 'picker' ? id : i}
          block={block}
          act={source.act}
        />
      ))}
    </Box>
  );
};

const BlockView = ({
  block,
  act,
}: {
  block: Block;
  act: ScreenSource['act'];
}) => {
  switch (block.type) {
    case 'gap':
      return <Box height={1} />;
    case 'text':
      return (
        <Box flexShrink={0}>
          <SpansView spans={block.spans} />
        </Box>
      );
    case 'picker':
      return (
        <Box flexShrink={0}>
          <PickerMenu
            mode={block.mode}
            message={block.message}
            options={block.options}
            onSelect={(value) =>
              act(block.action, Array.isArray(value) ? value : [value])
            }
          />
        </Box>
      );
  }
};

const SpansView = ({ spans }: { spans: Span[] }) => {
  const spinner = spans.findIndex(isSpinner);
  if (spinner === -1) return <TextSpans spans={spans} />;
  // Ink can't nest a spinner inside text, so it sits between two.
  return (
    <Box>
      <TextSpans spans={spans.slice(0, spinner)} />
      <Spinner />
      <TextSpans spans={spans.slice(spinner + 1)} />
    </Box>
  );
};

const TextSpans = ({ spans }: { spans: Span[] }) => (
  <Text>
    {spans.map((span, i) =>
      isSpinner(span) ? null : (
        <Text
          key={i}
          color={span.tone && Colors[span.tone]}
          bold={span.bold}
          dimColor={span.dim}
        >
          {span.text}
        </Text>
      ),
    )}
  </Text>
);
