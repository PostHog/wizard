/**
 * ProgressList — Reusable task checklist with status icons.
 * Extracted from StatusTab logic.
 */

import { Fragment } from 'react';
import { Box, Text } from '@tui/ink';
import { Spinner } from '@inkjs/ui';
import { Colors, Icons } from '@tui/styles';
import { LoadingBox } from './LoadingBox.js';

export interface ProgressItem {
  label: string;
  activeForm?: string;
  detail?: string; // shown under the row while it is pending
  status: 'pending' | 'in_progress' | 'completed' | 'skipped' | 'failed';
}

interface ProgressListProps {
  items: ProgressItem[];
  title?: string;
}

export const ProgressList = ({ items, title }: ProgressListProps) => {
  // A task found not needed leaves the list — it was never work to show.
  const visible = items.filter((t) => t.status !== 'skipped');
  const resolved = visible.filter((t) => t.status === 'completed').length;
  const total = visible.length;
  const notRequired = items.length - visible.length;

  return (
    <Box flexDirection="column">
      {title && (
        <>
          <Text bold>{title}</Text>
          <Text> </Text>
        </>
      )}
      {visible.length === 0 && <LoadingBox message="Analyzing project..." />}
      {visible.map((item, i) => {
        const icon =
          item.status === 'failed'
            ? Icons.warning
            : item.status === 'completed'
            ? Icons.squareFilled
            : item.status === 'in_progress'
            ? Icons.triangleRight
            : Icons.squareOpen;
        const color =
          item.status === 'failed'
            ? Colors.error
            : item.status === 'completed'
            ? Colors.success
            : item.status === 'in_progress'
            ? Colors.primary
            : Colors.muted;
        const label =
          item.status === 'in_progress' && item.activeForm
            ? item.activeForm
            : item.label;

        // One row per task: the pane is half the terminal, so truncate.
        return (
          <Fragment key={i}>
            <Text wrap="truncate">
              <Text color={color}>{icon}</Text>{' '}
              <Text dimColor={item.status === 'pending'}>{label}</Text>
            </Text>
            {item.detail && item.status === 'pending' && (
              <Box paddingLeft={2}>
                <Text dimColor>{item.detail}</Text>
              </Box>
            )}
          </Fragment>
        );
      })}
      {total > 0 && (
        <Box marginTop={1} gap={1}>
          <Spinner />
          <Text dimColor>
            {resolved < total
              ? `Progress: ${resolved}/${total} completed`
              : 'Cleaning up...'}
          </Text>
        </Box>
      )}
      {notRequired > 0 && (
        <Text dimColor>({notRequired} skipped as not required)</Text>
      )}
    </Box>
  );
};
