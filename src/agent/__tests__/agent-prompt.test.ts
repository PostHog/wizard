import { assemblePrompt, type PromptContext } from '@agent/agent-prompt';
import type { AgentRunDefinition } from '@agent/runner';
import { HostResolution } from '@shared/host-resolution';

function makeRunDef(
  overrides: Partial<AgentRunDefinition> = {},
): AgentRunDefinition {
  return {
    integrationLabel: 'test',
    spinnerMessage: 'Working...',
    successMessage: 'Done!',
    estimatedDurationMinutes: 5,
    reportFile: 'test-report.md',
    docsUrl: 'https://example.com/docs',
    ...overrides,
  };
}

const baseCtx: PromptContext = {
  projectId: 42,
  projectApiKey: 'phc_test123',
  host: HostResolution.fromApiHost('https://app.posthog.com'),
};

describe('assemblePrompt', () => {
  it('lists detected facts in the project section, and nothing without any', () => {
    const prompt = assemblePrompt(makeRunDef(), {
      ...baseCtx,
      facts: ['The app has a sign-in flow: identify users when they sign in.'],
    });
    expect(prompt).toContain('Detected before this run');
    expect(prompt).toContain('- The app has a sign-in flow');
    expect(assemblePrompt(makeRunDef(), baseCtx)).not.toContain(
      'Detected before this run',
    );
  });

  it('always includes project credentials in the default section', () => {
    const prompt = assemblePrompt(makeRunDef(), baseCtx);

    expect(prompt).toContain('42');
    expect(prompt).toContain('phc_test123');
    expect(prompt).toContain('https://app.posthog.com');
  });

  it('composes three sections in order: default → custom → skill', () => {
    const customFn = vi.fn(() => 'CUSTOM_INSTRUCTIONS');
    const runDef = makeRunDef({ customPrompt: customFn });
    const ctx: PromptContext = { ...baseCtx, skillPath: '/skills/test' };

    const prompt = assemblePrompt(runDef, ctx);

    // All three sections present
    expect(prompt).toContain('PostHog MCP server');
    expect(prompt).toContain('CUSTOM_INSTRUCTIONS');
    expect(prompt).toContain('SKILL.md');

    // Ordering is enforced
    const order = [
      prompt.indexOf('PostHog MCP server'),
      prompt.indexOf('CUSTOM_INSTRUCTIONS'),
      prompt.indexOf('SKILL.md'),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));

    // customPrompt receives the context
    expect(customFn).toHaveBeenCalledWith(ctx);
  });

  it("ends with each closing task's body, after the program's own instructions, with the app URL", () => {
    const runDef = makeRunDef({ customPrompt: () => 'CUSTOM_INSTRUCTIONS' });
    const closing =
      '---\ntype: hog-project\nlabel: Save\n---\nWRITE_POSTHOG_JSON';

    const prompt = assemblePrompt(runDef, baseCtx, [closing]);

    expect(prompt.indexOf('WRITE_POSTHOG_JSON')).toBeGreaterThan(
      prompt.indexOf('CUSTOM_INSTRUCTIONS'),
    );
    expect(prompt).not.toContain('type: hog-project');
    expect(prompt).toContain(`The PostHog app URL is ${baseCtx.host.appHost}.`);
  });

  it('omits custom and skill sections when not configured', () => {
    const prompt = assemblePrompt(makeRunDef(), baseCtx);

    expect(prompt).not.toContain('SKILL.md');
    // Only the default section — should be shorter than a full 3-section prompt
    const full = assemblePrompt(makeRunDef({ customPrompt: () => 'X' }), {
      ...baseCtx,
      skillPath: '/s',
    });
    expect(prompt.length).toBeLessThan(full.length);
  });
});
