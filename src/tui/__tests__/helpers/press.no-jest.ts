import type { render } from 'ink-testing-library';

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

/** Presses keys in order, each once the screen listens: Ink subscribes to input after it draws. */
export async function press(
  screen: ReturnType<typeof render>,
  ...keys: string[]
): Promise<void> {
  for (const key of keys) {
    await settle();
    screen.stdin.write(key);
  }
  await settle();
}
