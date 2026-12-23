import axios from 'axios';
import { ApiError, handleApiError, type Credentials } from '@shared/api';
import { wizardUserAgentForProgram } from '@shared/constants';
import {
  currentCredentials,
  rotateAfterUnauthorized,
} from '@shared/oauth-session';
import { analytics } from '@utils/analytics';
import {
  QuickSetupPlanSchema,
  QuickSetupStateSchema,
  type QuickSetupApplyBody,
  type QuickSetupPlan,
  type QuickSetupState,
} from './types';

// Keeps `program: self-driving` in the User-Agent so the backend attributes the setup to the wizard.
const USER_AGENT = wizardUserAgentForProgram('self-driving');

const isUnauthorized = (error: unknown): boolean =>
  axios.isAxiosError(error) && error.response?.status === 401;

export function quickSetupPath(projectId: number): string {
  return `/api/projects/${projectId}/signals/onboarding/quick_setup/`;
}

// The setup can wait on an admin for longer than the token lives, so a 401 rotates once and retries.
async function withFreshToken<T>(
  held: Credentials,
  call: (credentials: Credentials) => Promise<T>,
): Promise<T> {
  const credentials = await currentCredentials(held);
  try {
    return await call(credentials);
  } catch (error) {
    if (!isUnauthorized(error)) throw error;
    const recovery = await rotateAfterUnauthorized(credentials, {
      requireRefreshToken: true,
    });
    if (recovery.kind !== 'rotated') throw error;
    return call(recovery.credentials);
  }
}

// A refusal names its reason (GitHub not connected, a missing permission), and the generic 403 copy would drop it.
function toApiError(error: unknown, operation: string): ApiError {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const data: unknown = error.response?.data;
    const detail =
      data && typeof data === 'object' && 'detail' in data
        ? data.detail
        : undefined;
    if ((status === 400 || status === 403) && typeof detail === 'string') {
      return new ApiError(detail, status, error.config?.url);
    }
  }
  return handleApiError(error, operation);
}

function headers(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'User-Agent': USER_AGENT,
  };
}

export async function fetchQuickSetupPlan(
  held: Credentials,
  signal?: AbortSignal,
): Promise<QuickSetupPlan> {
  const endpoint = quickSetupPath(held.projectId);
  try {
    const data = await withFreshToken(held, async (credentials) => {
      const response = await axios.get<unknown>(
        `${credentials.host.apiHost}${endpoint}`,
        { headers: headers(credentials.accessToken), signal },
      );
      return response.data;
    });
    return QuickSetupPlanSchema.parse(data);
  } catch (error) {
    const apiError = toApiError(error, 'read the Self-driving setup plan');
    analytics.captureException(apiError, { endpoint });
    throw apiError;
  }
}

export async function applyQuickSetup(
  held: Credentials,
  body: QuickSetupApplyBody,
  signal?: AbortSignal,
): Promise<QuickSetupState> {
  const endpoint = quickSetupPath(held.projectId);
  try {
    const data = await withFreshToken(held, async (credentials) => {
      const response = await axios.post<unknown>(
        `${credentials.host.apiHost}${endpoint}`,
        body,
        { headers: headers(credentials.accessToken), signal },
      );
      return response.data;
    });
    return QuickSetupStateSchema.parse(data);
  } catch (error) {
    const apiError = toApiError(error, 'turn on Self-driving');
    analytics.captureException(apiError, { endpoint });
    throw apiError;
  }
}
