/**
 * Integration learn-deck — the narrative script played while the agent
 * runs the PostHog integration flow. Weaves typewriter lines, pauses,
 * `clear` markers, and the diagram blocks into one sequence.
 */

import { Text } from '@tui/ink';
import { Colors } from '@tui/styles';
import type { WizardStore } from '@tui/store';
import { TextRevealMode } from '@tui/primitives/TextBlock';
import type { ContentBlock } from '@tui/primitives/content-types';
import { StatusPeekTrigger } from '@tui/components/StatusPeekTrigger';
import { POSTHOG_DATA_FLOW } from './data-flow.js';
import { PRODUCT_SUITE_BLOCK } from '@tui/programs/shared/deck/product-suite';
import { LINE_CHART_BLOCK } from '@tui/programs/shared/deck/line-chart';
import { FUNNEL_BLOCK } from '@tui/programs/shared/deck/funnel';

export const getContentBlocks = (store?: WizardStore): ContentBlock[] => [
  {
    // Name comes from the login profile; falls back when absent (CI keys).
    content: store?.session.apiUser?.first_name
      ? `Welcome, ${store.session.apiUser.first_name}.`
      : 'Welcome.',
    pause: 3000,
    mode: TextRevealMode.Typewriter,
    animationInterval: 160,
  },

  { content: 'The Wizard is an agent.', pause: 4000 },

  {
    content: 'It handles the entire PostHog setup process on your behalf.',
    pause: 5000,
  },

  {
    content:
      "As we speak, it's building a plan to set up PostHog in your project.",
    pause: 6000,
  },

  { type: 'clear', pause: 2000 },

  {
    pause: 5000,
    persist: true,
    content: <StatusPeekTrigger store={store} />,
  },

  {
    pause: 6000,
    content: (
      <Text>
        Press{' '}
        <Text color={Colors.accent} bold>
          S
        </Text>{' '}
        to expand or collapse the status.
      </Text>
    ),
  },

  { type: 'clear', pause: 2000 },

  {
    content: 'It takes about eight minutes.',
    pause: 2000,
  },

  {
    content: 'So grab some coffee ☕️.',
    pause: 2000,
  },

  {
    content: 'Or stick around and learn about PostHog.',
    pause: 5000,
  },

  { type: 'clear', pause: 3000 },

  {
    content: 'Events are the foundation of the PostHog platform.',
    pause: 4000,
  },

  {
    content:
      'Every time an action is performed in your codebase — like button clicks, function calls, or thrown errors — we can capture an event.',
    pause: 6000,
  },

  {
    content: 'Events are sent to PostHog and joined with other product data.',
    pause: 6000,
  },

  { type: 'clear', pause: 1000 },

  { content: "Here's the flow.", pause: 1000 },

  POSTHOG_DATA_FLOW,

  { type: 'clear', pause: 2000 },

  {
    content:
      'With enough event data, you can answer powerful questions about your product.',
    pause: 4000,
  },

  { content: 'And create insights.', pause: 4000 },

  { type: 'clear', pause: 500 },

  { content: 'Like trends to measure growth.', pause: 2500 },

  LINE_CHART_BLOCK,

  { type: 'clear', pause: 500 },

  { content: 'Or funnels to reveal bottlenecks.', pause: 2500 },

  FUNNEL_BLOCK,

  { type: 'clear', pause: 1000 },

  {
    content: 'Use those signals to decide what to build next.',
    pause: 4000,
  },

  { content: 'PostHog has all the dev tools you need.', pause: 3000 },

  PRODUCT_SUITE_BLOCK,

  { type: 'clear', pause: 2000 },

  {
    content: 'The wizard is wiring up your PostHog stack with...',
    pause: 2500,
  },

  {
    type: 'lines',
    interval: 1000,
    pause: 12000,
    lines: [
      <Text>
        <Text color="cyan">{'  ◆ '}</Text>
        {'MCP              '}
        <Text color="cyan">{'◆ '}</Text>
        {'Product Analytics'}
      </Text>,
      <Text>
        <Text color="cyan">{'  ◆ '}</Text>
        {'Web Analytics    '}
        <Text color="cyan">{'◆ '}</Text>
        {'Error Tracking'}
      </Text>,
      <Text>
        <Text color="cyan">{'  ◆ '}</Text>
        {'Session Replay   '}
        <Text color="cyan">{'◆ '}</Text>
        {'AI Observability'}
      </Text>,
      <Text>
        <Text color="cyan">{'  ◆ '}</Text>
        {'Logs             '}
        <Text color="cyan">{'◆ '}</Text>
        {'Data Pipelines Sources'}
      </Text>,
      <Text>
        <Text color="cyan">{'  ◆ '}</Text>
        {'MCP Analytics'}
      </Text>,
    ],
  },
];
