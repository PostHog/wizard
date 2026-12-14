import { createWizardPiTools } from '@agent/runner/harness/pi/tools';
import { HOG_SETUP_REFERENCE_TOOL } from '../tools';

vi.mock('@shared/skill-menu', async (original) => ({
  ...(await original<typeof import('@shared/skill-menu')>()),
  fetchSkillMenu: vi.fn().mockResolvedValue(null),
}));

const PROJECT = '/projects/example-app';

describe('the hog setup reference', () => {
  it('keeps what hog already wrote and takes the values from the project context', () => {
    const reference = HOG_SETUP_REFERENCE_TOOL.text;

    expect(reference).toContain('keep every key as it is');
    expect(reference).toContain(
      "names a different PostHog project than\n   this run's, ask the person once with `wizard_ask`",
    );
    expect(reference).toMatch(
      /"Keep it" \(`keep`\) and "Switch to this project"/,
    );
    expect(reference).toMatch(
      /name both\s+projects and the path of the `posthog.json` that would change/,
    );
    expect(reference).toMatch(
      /then in each parent\s+folder up to the repository root, the folder that holds `\.git`\. Stop at\s+the first one you find: that is the existing file/,
    );
    expect(reference).toMatch(
      /isn't inside a git repository, look in the\s+project directory only/,
    );
    expect(reference).toMatch(
      /Never write a file in a sibling directory or outside the\s+repository/,
    );
    expect(reference).toContain('`hog query run - < query.sql`');
    expect(reference).toContain('marker stays as it is: hog owns that section');
    expect(reference).toContain(
      'the PostHog app URL from your project context',
    );
    expect(reference).toContain(
      'https://raw.githubusercontent.com/PostHog/posthog/master/hog/posthog.schema.json',
    );
  });

  it('is a tool on Pi that answers with the reference', async () => {
    const piTool = createWizardPiTools({
      workingDirectory: PROJECT,
      skillsBaseUrl: 'http://localhost:0',
    }).find((t) => t.name === HOG_SETUP_REFERENCE_TOOL.name);

    const piOutput = (await (
      piTool?.execute as (id: string, args: unknown) => Promise<unknown>
    )('call-1', {})) as { content: [{ text: string }] };

    expect(piOutput.content[0].text).toBe(HOG_SETUP_REFERENCE_TOOL.text);
  });
});
