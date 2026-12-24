import { AgentOutputSignals } from '@agent/output-signals';
import { AgentSignals, REMARK_INSTRUCTION, abortReason } from '@agent/signals';

describe('abortReason', () => {
  // Programs match the reason with anchored regexes, so the decoration a model
  // adds around the line must not reach them.
  it.each([
    ['[ABORT] no mcp server found', 'no mcp server found'],
    ['Stopping.\n[ABORT] no mcp server found\nDone', 'no mcp server found'],
    ['[ABORT] no mcp server found.', 'no mcp server found'],
    ['[ABORT] `no mcp server found`', 'no mcp server found'],
    ['**[ABORT] no mcp server found**', 'no mcp server found'],
    ['[ABORT]: no mcp server found', 'no mcp server found'],
    ['[ABORT] no mcp server found\r\n', 'no mcp server found'],
    ['[ABORT] rmcp older than 3.7', 'rmcp older than 3.7'],
    ['[ABORT] "no mcp server found"', 'no mcp server found'],
    ['[ABORT]\nno mcp server found', 'no mcp server found'],
    // Nothing left after stripping still aborts, with the raw text as the reason.
    ['[ABORT] .', '.'],
    ['[ABORT] **', '**'],
  ])('reads %j as %j', (text, reason) => {
    expect(abortReason(text)).toBe(reason);
  });

  it.each(['no marker here', '[ABORT]'])('finds no reason in %j', (text) => {
    expect(abortReason(text)).toBeUndefined();
  });
});

describe('REMARK_INSTRUCTION', () => {
  it('carries the marker but no literal placeholder a model could echo', () => {
    // gpt-5-mini echoed "Your remark here" verbatim from the old wording.
    expect(REMARK_INSTRUCTION).toContain(AgentSignals.WIZARD_REMARK);
    expect(REMARK_INSTRUCTION).not.toMatch(/your remark here/i);
  });

  it('drops a remark that merely echoes the instruction', () => {
    // Field bug twice over: gpt-5-mini replied with whatever trailed the
    // marker in the format clause. Any instruction substring is an echo.
    const echoed = REMARK_INSTRUCTION.split(AgentSignals.WIZARD_REMARK)[1]
      .trim()
      .slice(0, 40);
    const signals = new AgentOutputSignals();
    signals.push(`${AgentSignals.WIZARD_REMARK} ${echoed}`);
    expect(signals.remark()).toBeUndefined();
  });

  it('keeps a genuine remark', () => {
    const signals = new AgentOutputSignals();
    signals.push(
      `${AgentSignals.WIZARD_REMARK} The Astro skill lacked hybrid-render env var docs.`,
    );
    expect(signals.remark()).toBe(
      'The Astro skill lacked hybrid-render env var docs.',
    );
  });

  describe('before it reaches analytics', () => {
    const remarkOf = (text: string) => {
      const signals = new AgentOutputSignals();
      signals.push(`${AgentSignals.WIZARD_REMARK} ${text}`);
      return signals.remark();
    };

    it('redacts secret-shaped tokens', () => {
      const remark = remarkOf(
        'The .env had OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwx and a phx_abc123 key.',
      );
      expect(remark).not.toContain('sk-abcdefghijklmnopqrstuvwx');
      expect(remark).not.toContain('phx_abc123');
      expect(remark).toContain('[redacted]');
    });

    it('strips control and escape characters', () => {
      expect(
        remarkOf('Docs were \u001b[31mmissing\u001b[0m a\u0007 step.'),
      ).toBe('Docs were [31mmissing[0m a step.');
    });

    it('masks the home directory in a path', () => {
      expect(remarkOf('Edited /Users/alice/app/next.config.js twice.')).toBe(
        'Edited ~/app/next.config.js twice.',
      );
    });

    it('caps the length', () => {
      const remark = remarkOf('x'.repeat(5000));
      expect(remark?.length).toBeLessThanOrEqual(500);
    });

    it('skips a remark that is empty once sanitized and reads the next one', () => {
      const signals = new AgentOutputSignals();
      signals.push(`${AgentSignals.WIZARD_REMARK} \u0007`);
      signals.push(`${AgentSignals.WIZARD_REMARK} A real remark.`);
      expect(signals.remark()).toBe('A real remark.');
    });
  });

  it('extracts the real remark even when the model echoes the ask first', () => {
    // Field bug: gpt-5.4 echoed the whole instruction (which carries the
    // marker) BEFORE answering. The parser must skip the echo and keep
    // scanning to the real remark, not give up on the first marker.
    const signals = new AgentOutputSignals();
    signals.push(REMARK_INSTRUCTION); // the echoed ask — carries the marker
    signals.push(
      `${AgentSignals.WIZARD_REMARK} posthog-node was already installed in this repo.`,
    );
    expect(signals.remark()).toBe(
      'posthog-node was already installed in this repo.',
    );
  });
});

describe('AgentOutputSignals', () => {
  it('drops prose but detects each signal marker', () => {
    const signals = new AgentOutputSignals();
    signals.push('Thinking about the integration plan...'); // prose, dropped
    signals.push('Reading files and editing config'); // prose, dropped
    signals.push('Hit a wall. API Error: 401 unauthorized');
    signals.push('[ERROR-MCP-MISSING] could not reach MCP');

    expect(signals.hasApiError()).toBe(true);
    expect(signals.hasApiErrorStatus(401)).toBe(true);
    expect(signals.hasApiErrorStatus(429)).toBe(false);
    expect(signals.has('MCP_MISSING')).toBe(true);
    expect(signals.has('RESOURCE_MISSING')).toBe(false);
    expect(signals.remark()).toBeUndefined();
  });

  it('forgets API error lines after a re-mint but keeps every other signal', () => {
    const signals = new AgentOutputSignals();
    signals.push('API Error: 401 token expired');
    signals.push('[ERROR-MCP-MISSING] could not reach MCP');

    signals.forgetApiErrors();

    expect(signals.hasApiError()).toBe(false);
    expect(signals.hasApiErrorStatus(401)).toBe(false);
    expect(signals.has('MCP_MISSING')).toBe(true);
  });

  it('treats the API error status as a parameter, not a fixed marker', () => {
    const signals = new AgentOutputSignals();
    signals.push('API Error: 503 service unavailable');

    expect(signals.hasApiError()).toBe(true); // generic match via the prefix
    expect(signals.hasApiErrorStatus(503)).toBe(true);
    expect(signals.hasApiErrorStatus(500)).toBe(false);
  });

  it('extracts only the API Error lines for the message', () => {
    const signals = new AgentOutputSignals();
    signals.push('Some prose before the error');
    signals.push('Request failed: API Error: 429 rate limited, retry later');

    expect(signals.hasApiErrorStatus(429)).toBe(true);
    expect(signals.apiErrorMessage()).toBe(
      'API Error: 429 rate limited, retry later',
    );
  });

  it('extracts the trimmed remark after the marker', () => {
    const signals = new AgentOutputSignals();
    signals.push(
      'Done. [WIZARD-REMARK] The MCP schema was larger than expected.',
    );

    expect(signals.remark()).toBe('The MCP schema was larger than expected.');
  });

  it('returns undefined extractions when no matching lines were retained', () => {
    const signals = new AgentOutputSignals();
    signals.push('Nothing interesting here');

    expect(signals.apiErrorMessage()).toBeUndefined();
    expect(signals.remark()).toBeUndefined();
  });

  describe('apiKeySource', () => {
    it('flags a stored "/login managed key" as a managed login', () => {
      const signals = new AgentOutputSignals();
      signals.recordApiKeySource('/login managed key');

      expect(signals.apiKeySource).toBe('/login managed key');
      expect(signals.usedManagedLogin()).toBe(true);
    });

    it('does not flag an explicit API key as a managed login', () => {
      const signals = new AgentOutputSignals();
      signals.recordApiKeySource('ANTHROPIC_API_KEY');

      expect(signals.usedManagedLogin()).toBe(false);
    });

    it('is absent (and not a managed login) when never recorded', () => {
      const signals = new AgentOutputSignals();

      expect(signals.apiKeySource).toBeUndefined();
      expect(signals.usedManagedLogin()).toBe(false);
    });

    it('ignores an undefined source so a later real value can win', () => {
      const signals = new AgentOutputSignals();
      signals.recordApiKeySource(undefined);
      expect(signals.apiKeySource).toBeUndefined();

      signals.recordApiKeySource('/login managed key');
      expect(signals.usedManagedLogin()).toBe(true);
    });
  });

  describe('skillInstallFailure', () => {
    it('returns the detail after the marker', () => {
      const signals = new AgentOutputSignals();
      signals.push('some prose');
      signals.push(
        '[SKILL-INSTALL-FAILED] integration-nextjs-app-router — download timed out',
      );

      expect(signals.skillInstallFailure()).toBe(
        'integration-nextjs-app-router — download timed out',
      );
    });

    it("reports '' for a bare marker so the failure is never lost", () => {
      const signals = new AgentOutputSignals();
      signals.push('[SKILL-INSTALL-FAILED]');

      expect(signals.skillInstallFailure()).toBe('');
    });

    it('is undefined when the skill installed fine', () => {
      const signals = new AgentOutputSignals();
      signals.push('[STATUS] Installing skill');

      expect(signals.skillInstallFailure()).toBeUndefined();
    });
  });
});
