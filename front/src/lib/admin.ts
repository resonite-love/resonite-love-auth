export type AdminUser = {
  id: string; displayName: string | null; avatarDataUrl: string | null; createdAt: string; registrationPending: boolean;
  resoniteUserId: string | null; resoniteUsername: string | null; discordId: string | null; misskeyId: string | null;
  aliases: string[]; misskeyAccounts: {origin: string; externalUserId: string; username: string}[];
};
export type ServiceKey = {
  id: string; name: string; prefix: string; scopes: string[]; createdById: string;
  createdAt: string; expiresAt: string | null; revokedAt: string | null; lastUsedAt: string | null;
};
export async function adminRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch('/api/admin' + path, {credentials: 'same-origin', cache: 'no-store', ...options,
    headers: {'Content-Type': 'application/json', ...options.headers}});
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || '処理できませんでした。');
  return data as T;
}
