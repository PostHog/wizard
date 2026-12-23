/** The invocation's login: the caller's, the store's, or a provider's, recorded in the store. */
import type { Credentials } from '@shared/api';
import { configureOAuthSession } from '@shared/oauth-session';
import { analytics, groupsFromUser } from '@utils/analytics';
import {
  rotateCredentials,
  type CredentialsProvider,
  type ResolvedProgramCredentials,
} from './credentials';
import type { SessionStore } from '@services/session';

/**
 * Log in for `programId` once per store: a login the caller holds wins, then
 * the store's, then `provider`'s. A new login is written to the store, and the
 * user is identified so feature flags can target them.
 */
export async function logIn(
  programId: string,
  store: SessionStore,
  options: {
    credentials?: ResolvedProgramCredentials;
    provider?: CredentialsProvider;
    signal: AbortSignal;
    completionScopeOptional?: boolean;
  },
): Promise<ResolvedProgramCredentials> {
  const held = store.session.credentials;
  let login: ResolvedProgramCredentials | undefined =
    options.credentials ??
    (held
      ? {
          posthog: held,
          project: store.session.apiProject,
          apiUser: store.session.apiUser,
          roleAtOrganization: store.session.roleAtOrganization,
        }
      : undefined);
  if (!login && options.provider) {
    login = await options.provider.resolve(programId, {
      signal: options.signal,
      completionScopeOptional: options.completionScopeOptional,
    });
  }
  if (!login) {
    throw new Error(`Credentials are required to run ${programId}.`);
  }
  // A dev or test `--ci` run carries a pre-issued gateway token on its login.
  const gateway = store.session.ciGateway;
  if (gateway && !login.posthog.gateway) {
    login = { ...login, posthog: { ...login.posthog, gateway } };
  }
  if (login.posthog !== held) {
    store.setLogin({
      posthog: login.posthog,
      project: login.project,
      apiUser: login.apiUser,
      roleAtOrganization: login.roleAtOrganization,
    });
  }
  if (login.apiUser) analytics.identifyUser(login.apiUser);
  analytics.setGroups(
    groupsFromUser(login.apiUser, login.posthog.host.apiHost),
  );
  return login;
}

/** Refresh this login's token as it nears expiry or meets a 401, recording each new token in the store. */
export function keepLoginFresh(
  store: SessionStore,
  credentials: Credentials,
): void {
  configureOAuthSession(credentials, {
    rotate: (held) => rotateCredentials(held, store.session.baseUrl),
    onRefreshed: (refreshed) => {
      const current = store.session.credentials;
      // A refresh replaces only the token fields; the login keeps its host.
      store.setAccessToken(
        current
          ? {
              ...current,
              accessToken: refreshed.accessToken,
              refreshToken: refreshed.refreshToken,
              expiresAt: refreshed.expiresAt,
            }
          : refreshed,
      );
    },
  });
}
