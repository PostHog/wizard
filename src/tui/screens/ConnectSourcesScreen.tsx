import { Box, Text } from '@tui/ink';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import type { WizardStore } from '@tui/store';
import {
  ModalOverlay,
  osc8Hyperlink,
  truncateUrlLabel,
} from '@tui/primitives/index';
import { Colors, Icons } from '@tui/styles';
import {
  KeyMatch,
  useKeyBindings,
  type KeyBinding,
} from '@tui/hooks/useKeyBindings';
import { copyToClipboard, openInBrowser } from '@utils/clipboard';
import { getDetectedWarehouseSources, type DetectedSource } from '@programs';
import type { ConnectSourceLink, PendingConnect } from '@agent/types';

const CARD_WIDTH = 78;
// The card's text area, less the indent that lines the link up with the row labels.
const LINK_WIDTH = CARD_WIDTH - 8 - 3;

interface ConnectSourcesScreenProps {
  store: WizardStore;
}

type ConnectRow = ConnectSourceLink & { label: string; isDetected: boolean };

function toConnectRows(
  pending: PendingConnect,
  detected: DetectedSource[],
): ConnectRow[] {
  const detectedByKind = new Map(
    detected.map((source) => [source.kind, source]),
  );
  return pending.sources.map((link) => ({
    ...link,
    label: detectedByKind.get(link.kind)?.label ?? link.kind,
    isDetected: detectedByKind.has(link.kind),
  }));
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

type RowStatus = { text: string; color: string };

function sourceStatus(isConnected: boolean, isOpened: boolean): RowStatus {
  if (isConnected) {
    return { text: `${Icons.check} connected`, color: Colors.success };
  }
  if (isOpened) return { text: '● waiting', color: Colors.accent };
  return { text: '○ not connected', color: Colors.muted };
}

function totalStatus(connectedCount: number, total: number): RowStatus {
  const isComplete = connectedCount === total;
  return {
    text: `${isComplete ? '●' : '○'} ${connectedCount}/${total} connected`,
    color: isComplete ? Colors.success : Colors.muted,
  };
}

const MenuRow = ({
  isFocused,
  label,
  status,
  children,
}: {
  isFocused: boolean;
  label: string;
  status?: RowStatus;
  children?: ReactNode;
}) => (
  <Box
    paddingX={1}
    backgroundColor={isFocused ? Colors.accent : undefined}
    justifyContent="space-between"
  >
    <Text color={isFocused ? Colors.titleColor : undefined} wrap="truncate-end">
      {isFocused ? Icons.triangleSmallRight : ' '} <Text bold>{label}</Text>
      {children}
    </Text>
    {status && (
      <Box flexShrink={0} marginLeft={1}>
        <Text bold color={isFocused ? Colors.titleColor : status.color}>
          {status.text}
        </Text>
      </Box>
    )}
  </Box>
);

const ConnectSourcesCard = ({
  store,
  requestId,
  rows,
  indexUrl,
  connectedKinds,
}: ConnectSourcesCardProps) => {
  const [focusedIndex, setFocusedIndex] = useState(0);
  const openedKinds = new Set(store.connectOpenedKinds(requestId));
  const connectedSet = new Set(connectedKinds);

  const allSourcesIndex = rows.length;
  const continueIndex = rows.length + 1;
  const focusedSource = rows.at(focusedIndex);
  const focusedUrl =
    focusedSource?.connectUrl ??
    (focusedIndex === allSourcesIndex ? indexUrl : undefined);

  const markFocusedOpened = () => {
    if (focusedSource) {
      store.markConnectSourceOpened(requestId, focusedSource.kind);
    } else {
      store.markAllConnectSourcesOpened(requestId);
    }
  };
  const openFocused = (url: string) => {
    store.noteConnectUsed(requestId);
    void openInBrowser(url).then((didOpen) => {
      if (didOpen) markFocusedOpened();
    });
  };
  const copyFocused = (url: string) => {
    store.noteConnectUsed(requestId);
    void copyToClipboard(url).then((didCopy) => {
      if (didCopy) markFocusedOpened();
    });
  };
  const leave = () => {
    store.resolvePendingConnect({
      opened: rows
        .map((row) => row.kind)
        .filter((kind) => openedKinds.has(kind)),
      openedAllSources: store.hasOpenedAllConnectSources(requestId),
    });
  };

  const rowBindings: KeyBinding[] = focusedUrl
    ? [
        {
          match: [KeyMatch.Return, 'o'],
          label: 'enter/o',
          action: 'open',
          priority: 1,
          handler: () => openFocused(focusedUrl),
        },
        {
          match: 'c',
          label: 'c',
          action: 'copy link',
          priority: 2,
          handler: () => copyFocused(focusedUrl),
        },
      ]
    : [
        {
          match: KeyMatch.Return,
          label: 'enter',
          action: 'continue',
          priority: 1,
          handler: leave,
        },
      ];

  useKeyBindings('connect-sources', [
    {
      match: [KeyMatch.UpArrow, KeyMatch.DownArrow],
      label: '↑↓',
      action: 'move',
      priority: 0,
      handler: (_input, key) => {
        store.noteConnectUsed(requestId);
        const step = key.upArrow ? -1 : 1;
        const count = continueIndex + 1;
        setFocusedIndex((current) => (current + step + count) % count);
      },
    },
    ...rowBindings,
    {
      match: KeyMatch.Escape,
      label: 'esc',
      action: 'continue',
      priority: 3,
      handler: leave,
    },
  ]);

  const labelWidth = Math.max(...rows.map((row) => row.label.length)) + 4;
  const isAllConnected = connectedSet.size === rows.length;

  return (
    <ModalOverlay
      borderColor={Colors.primary}
      title="Connect your data sources"
      width={CARD_WIDTH}
    >
      <Text>
        {isAllConnected
          ? 'Your sources are connected.'
          : 'Press enter to connect your data sources to PostHog.'}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {rows.map((row, index) => (
          <MenuRow
            key={row.kind}
            isFocused={index === focusedIndex}
            label={row.label.padEnd(labelWidth)}
            status={sourceStatus(
              connectedSet.has(row.kind),
              openedKinds.has(row.kind),
            )}
          >
            {row.isDetected && (
              <Text dimColor={index !== focusedIndex}>found</Text>
            )}
          </MenuRow>
        ))}
        <MenuRow
          isFocused={focusedIndex === allSourcesIndex}
          label="All sources"
          status={totalStatus(connectedSet.size, rows.length)}
        />
      </Box>
      {/* Keeps its row while Continue is focused, so the card does not jump. */}
      <Box marginY={1} paddingLeft={3} height={1}>
        {focusedUrl && (
          <Text color={Colors.accent} underline wrap="truncate-end">
            {osc8Hyperlink(
              focusedUrl,
              truncateUrlLabel(focusedUrl, LINK_WIDTH),
            )}
          </Text>
        )}
      </Box>
      <MenuRow isFocused={focusedIndex === continueIndex} label="Continue" />
    </ModalOverlay>
  );
};
