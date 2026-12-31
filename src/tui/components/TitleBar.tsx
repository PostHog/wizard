import { Box, Text } from '@tui/ink';
import { Colors } from '@tui/styles';

const FEEDBACK = 'Feedback: wizard@posthog.com ';
const FEEDBACK_SHORT = ' wizard@posthog.com ';

interface TitleBarProps {
  version: string;
  width: number;
}

export const TitleBar = ({ version, width }: TitleBarProps) => {
  const fullTitle = ` PostHog Wizard v${version}`;
  const needShort = width < fullTitle.length + FEEDBACK.length;
  const feedback = needShort ? FEEDBACK_SHORT : FEEDBACK;
  const title =
    needShort && fullTitle.length + feedback.length > width
      ? ` Wizard v${version}`
      : fullTitle;
  const gap = Math.max(0, width - title.length - feedback.length);
  const padding = ' '.repeat(gap);

  return (
    <Box width={width} overflow="hidden">
      <Text backgroundColor={Colors.accent} color={Colors.titleColor}>
        {title}
        {padding}
        {feedback}
      </Text>
    </Box>
  );
};
