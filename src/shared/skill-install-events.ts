import { analytics } from '@utils/analytics';

export function installSucceeded(skillId: string): { success: true } {
  analytics.wizardCapture('skill installed', {
    skill_id: skillId,
    platform: process.platform,
  });
  return { success: true };
}

export function installFailed(
  skillId: string,
  step: 'download' | 'extract' | 'scan',
  failure: unknown,
  installDir: string,
): { success: false; error: string } {
  const message =
    failure instanceof Error ? failure.message : JSON.stringify(failure);
  const error = message.split(installDir).join('.');
  analytics.wizardCapture('skill install failed', {
    skill_id: skillId,
    step,
    platform: process.platform,
    error: error.slice(0, 500),
  });
  return { success: false, error };
}
