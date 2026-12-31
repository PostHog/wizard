import {
  Children,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Text as InkText, type TextProps } from 'ink';
import { keepTextStyling } from '@utils/terminal-text';

const isFragment = (
  child: ReactNode,
): child is ReactElement<{ children?: ReactNode }> =>
  isValidElement(child) && child.type === Fragment;

export function Text({ children, ...props }: TextProps) {
  return (
    <InkText {...props}>
      {Children.map(children, (child) => {
        if (typeof child === 'string') return keepTextStyling(child);
        if (isFragment(child)) return <Text>{child.props.children}</Text>;
        return child;
      })}
    </InkText>
  );
}
