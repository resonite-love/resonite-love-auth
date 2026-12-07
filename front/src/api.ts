export const loginRequest = async (userId: string, lang: string, mode: "login" | "link" = "login") => {

  if (!userId) return {success: false, message: "userId is empty"}
  const res = await fetch("/api/loginRequest", {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({userId: userId, lang, mode})
  })

  return await res.json()
}

export const login = async (token: string) => {
  const res = await fetch("/api/login", {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({token: token})
  })

  return await res.json()
}

export type BasicResponse = {
  success: boolean
  message: string
}

export interface ClaimResponse extends BasicResponse {
  token: string
}

export const refresh = async () => {
  const res = await fetch("/api/refresh", {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({})
  })

  return await res.json() as BasicResponse
}

export const claim = async (link?: string) => {
  const url = link ? `/api/claim?link=${link}` : "/api/claim"

  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json'
    },
  })
  return await res.json() as ClaimResponse
}

export const logout = async () => {
  const res = await fetch("/api/logout", {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({})
  })

  return await res.json() as BasicResponse
}

export const getUserInfo = async () => {
  const res = await fetch("/api/user", {
    headers: {
      'Content-Type': 'application/json'
    },
  })

  return await res.json()
}

export const discordOAuth = async (mode: "login" | "link" = "login") => {
  const res = await fetch("/api/oauth/discord?mode=" + mode, {
    headers: {
      'Content-Type': 'application/json'
    },
  })

  const result = await res.json()
  if (result.success) {
    window.location.href = result.url
  }
  return result;
}

export const discordLink = async (code: string, state: string | null, iss: string | null) => {
  const res = await fetch("/api/oauth/discord/link", {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({code, state, iss})
  })

  return await res.json()
}

export const discordUnlink = async () => {
  const res = await fetch("/api/oauth/discord", {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json'
    },
  })

  return await res.json()
}

export const discordLogin = async (code: string, state: string | null, iss: string | null) => {
  const res = await fetch("/api/oauth/discord", {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({code, state, iss})
  })

  return await res.json()
}

export const claimMisskeyLink = async (origin = "https://misskey.resonite.love", mode: "login" | "link" = "login") => {
  const res = await fetch(`/api/oauth/misskey/claimAuthLink?origin=${encodeURIComponent(origin)}&mode=${mode}`, {
    headers: {
      'Content-Type': 'application/json'
    },
  })

  return await res.json()
}

export const linkMisskey = async (code: string, state: string | null, iss: string | null) => {
  const res = await fetch("/api/oauth/misskey/link", {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({code, state, iss})
  })

  return await res.json()
}

export const unlinkMisskey = async (origin = "https://misskey.resonite.love") => {
  const res = await fetch(`/api/oauth/misskey?origin=${encodeURIComponent(origin)}`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json'
    },
  })

  return await res.json()
}

export const loginWithMisskey = async (code: string, state: string | null, iss: string | null) => {
  const res = await fetch("/api/oauth/misskey", {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({code, state, iss})
  })

  return await res.json()
}

export const getResoniteUserByUserId = async (userId: string) => {
  const res = await fetch(`/api/proxy/resonite/users/${userId}`, {
    headers: {
      'Content-Type': 'application/json'
    },
  })

  return await res.json()
}

export const searchResoniteUser = async (query: string) => {
  const res = await fetch(`/api/proxy/resonite/users?name=${query}`, {
    headers: {
      'Content-Type': 'application/json'
    },
  })

  return await res.json()
}
export const registrationAction = async (action: "start" | "complete" | "cancel") => {
  const response = await fetch("/api/registration/" + action, {method: "POST", headers: {"Content-Type": "application/json"}, body: "{}"});
  return await response.json();
};

export const unlinkResonite = async () => {
  const response = await fetch('/api/oauth/resonite', {method: 'DELETE'});
  return await response.json();
};
export const updateDisplayName = async (displayName: string) => {
  const response = await fetch('/api/user', {method: 'PATCH',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify({displayName})});
  return await response.json();
};

export const saveAvatar = async (dataUrl: string) => {
  const response = await fetch('/api/user/avatar', {method: 'PUT',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify({dataUrl})});
  return await response.json();
};
export const deleteAvatar = async () => {
  const response = await fetch('/api/user/avatar', {method: 'DELETE'});
  return await response.json();
};

export type BankBalance =
  | {status: 'ready'; balance: string}
  | {status: 'not_linked' | 'unavailable' | 'disabled'};

export const getBankBalance = async (signal: AbortSignal): Promise<BankBalance> => {
  const response = await fetch('/api/apps/zoubank/balance', {signal, cache: 'no-store'});
  if (!response.ok) throw new Error('Bank balance unavailable');
  return await response.json() as BankBalance;
};
