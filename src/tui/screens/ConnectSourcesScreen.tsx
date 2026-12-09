import { Box, Text } from 'ink';
import { useState, useSyncExternalStore } from 'react';
import type { WizardStore } from '@tui/store';
import {
  ModalOverlay,
  osc8Hyperlink,
  truncateUrlLabel,
} from '@tui/primitives/index';
import { Colors, Icons } from '@tui/styles';
import { KeyMatch, useKeyBindings } from '@tui/hooks/useKeyBindings';
import { copyToClipboard, openInBrowser } from '@utils/clipboard';
import { getDetectedWarehouseSources, type DetectedSource } from '@programs';
import type { ConnectSourceLink, PendingConnect } from '@agent/types';

const CARD_WIDTH = 76;
const CARD_TEXT_WIDTH = CARD_WIDTH - 8;
const ALL_SOURCES_PREFIX = 'All sources: ';

interface ConnectSourcesScreenProps {
  store: WizardStore;
}

type ConnectRow = ConnectSourceLink & { label: string; signal: string };

function toConnectRows(
  pending: PendingConnect,
  detected: DetectedSource[],
): ConnectRow[] {
  const detectedByKind = new Map(
    detected.map((source) => [source.kind, source]),
  );
  return pending.sources.map((link) => {
    const match = detectedByKind.get(link.kind);
    return {
      ...link,
      label: match?.label ?? link.kind,
      signal: match ? 'found' : '',
    };
  });
}

function connectTip(row: ConnectRow): string {
  if (row.authMethod === 'oauth') {
    return `sign in with ${row.label} on the PostHog page`;
  }
  return `enter the ${row.label} connection details on the PostHog page, never here`;
}

export const ConnectSourcesScreen = ({ store }: ConnectSourcesScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  const pending = store.session.pendingConnect;
  if (!pending || pending.sources.length === 0) return null;

  const rows = toConnectRows(
    pending,
    getDetectedWarehouseSources(store.session),
  );
  return (
    <ConnectSourcesCard
      key={pending.id}
      store={store}
      requestId={pending.id}
      rows={rows}
      indexUrl={pending.indexUrl}
      connectedKinds={pending.connected ?? []}
    />
  );
};

interface ConnectSourcesCardProps {
  store: WizardStore;
  requestId: string;
  rows: ConnectRow[];
  indexUrl: string;
  connectedKinds: string[];
}

const RowStatus = ({
  isConnected,
  isOpened,
}: {
  isConnected: boolean;
  isOpened: boolean;
}) => {
  if (isConnected) {
    return <Text color={Colors.success}>{Icons.check} connected</Text>;
  }
  if (isOpened) return <Text color={Colors.accent}>● opened</Text>;
  return <Text color={Colors.accent}>○ to do</Text>;
};

const ConnectSourcesCard = ({
  store,
  requestId,
  rows,
  indexUrl,
  connectedKinds,
}: ConnectSourcesCardProps) => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const openedKinds = new Set(store.connectOpenedKinds(requestId));
  const connectedSet = new Set(connectedKinds);
  const openedNotConnectedCount = rows.filter(
    (row) => openedKinds.has(row.kind) && !connectedSet.has(row.kind),
  ).length;

  const selected = rows[selectedIndex];
  const markOpened = (kind: string) =>
    store.markConnectSourceOpened(requestId, kind);
  const openedInRowOrder = () =>
    rows.map((row) => row.kind).filter((kind) => openedKinds.has(kind));

  useKeyBindings('connect-sources', [
    {
      match: [KeyMatch.UpArrow, KeyMatch.DownArrow],
      label: '↑↓',
      action: 'select',
      priority: 0,
      handler: (_input, key) => {
        const step = key.upArrow ? -1 : 1;
        setSelectedIndex(
          (current) => (current + step + rows.length) % rows.length,
        );
      },
    },
    {
      match: 'o',
      label: 'o',
      action: 'open',
      priority: 1,
      handler: () => {
        void openInBrowser(selected.connectUrl).then((didOpen) => {
          if (didOpen) markOpened(selected.kind);
        });
      },
    },
    {
      match: 'c',
      label: 'c',
      action: 'copy link',
      priority: 2,
      handler: () => {
        void copyToClipboard(selected.connectUrl).then((didCopy) => {
          if (didCopy) markOpened(selected.kind);
        });
      },
    },
    {
      match: 'a',
      label: 'a',
      action: 'all sources page',
      priority: 3,
      handler: () => void openInBrowser(indexUrl),
    },
    {
      match: KeyMatch.Return,
      label: 'enter',
      action: 'done',
      priority: 4,
      handler: () =>
        store.resolvePendingConnect({
          outcome: 'done',
          opened: openedInRowOrder(),
        }),
    },
    {
      match: KeyMatch.Escape,
      label: 'esc',
      action: 'skip',
      priority: 5,
      handler: () =>
        store.resolvePendingConnect({
          outcome: 'skipped',
          opened: openedInRowOrder(),
        }),
    },
  ]);

  const labelWidth = Math.max(...rows.map((row) => row.label.length)) + 2;

  return (
    <ModalOverlay
      borderColor={Colors.primary}
      title="Connect your data sources"
      width={CARD_WIDTH}
      footer={
        <Box flexDirection="column">
          <Text>
            <Text bold>{selected.label}</Text>
            <Text dimColor>{'  tip: '}</Text>
            {connectTip(selected)}
          </Text>
          <Text color={Colors.accent} underline wrap="wrap">
            {osc8Hyperlink(selected.connectUrl)}
          </Text>
        </Box>
      }
    >
      <Box justifyContent="flex-end">
        <Text dimColor>
          {connectedSet.size} of {rows.length} connected ·{' '}
          {openedNotConnectedCount} opened
        </Text>
      </Box>
      <Text>Open each source in PostHog to finish connecting it.</Text>
      <Text wrap="truncate-end">
        <Text dimColor>{ALL_SOURCES_PREFIX}</Text>
        <Text color={Colors.accent} underline>
          {osc8Hyperlink(
            indexUrl,
            truncateUrlLabel(
              indexUrl,
              CARD_TEXT_WIDTH - ALL_SOURCES_PREFIX.length,
            ),
          )}
        </Text>
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {rows.map((row, index) => {
          const isSelected = index === selectedIndex;
          const isOpened = openedKinds.has(row.kind);
          return (
            <Box key={row.kind}>
              <Box width={2} flexShrink={0}>
                <Text color={Colors.accent}>
                  {isSelected ? Icons.triangleSmallRight : ' '}
                </Text>
              </Box>
              <Box width={labelWidth} flexShrink={0}>
                <Text bold color={isSelected ? Colors.accent : undefined}>
                  {row.label}
                </Text>
              </Box>
              <Box flexGrow={1} flexShrink={1}>
                <Text dimColor wrap="truncate-end">
                  {row.signal}
                </Text>
              </Box>
              <Box flexShrink={0} marginLeft={1}>
                <RowStatus
                  isConnected={connectedSet.has(row.kind)}
                  isOpened={isOpened}
                />
              </Box>
            </Box>
          );
        })}
      </Box>
    </ModalOverlay>
  );
};
