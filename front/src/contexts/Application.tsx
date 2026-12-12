import {createContext, ReactNode, useContext, useEffect, useRef, useState} from "react";
import {claim, discordLink, discordLogin, getUserInfo, linkMisskey, login as apiLogin,
  loginRequest, loginWithMisskey, refresh} from "../api.ts";
import {useTranslation} from "./Translation.tsx";
import {localMisskeyOrigin} from "../config.ts";
import {Language} from "../components/LanguageButton.tsx";

export type LoginState = "notLoggedIn" | "loginRequested" | "loggedIn";
export interface AuthUserInfo {
  id: string;
  displayName?: string | null;
  avatarDataUrl?: string | null;
  isAdmin?: boolean;
  resoniteUserId?: string | null;
  resoniteUsername?: string | null;
  discordId?: string | null;
  misskeyId?: string | null;
  registrationPending: boolean;
  linkingExistingAccount: boolean;
  misskeyAccounts?: {origin: string; externalUserId: string; username: string}[];
}
export interface IAppState {
  version: string;
  loginState: LoginState;
  setLoginState: (state: LoginState) => void;
  userInfo: AuthUserInfo | null;
  userId: string;
  setUserId: (userId: string) => void;
  username: string;
  loaded: boolean;
  loginReq: (userId: string) => void;
  login: (loginToken: string) => void;
}
const AppStateContext = createContext<IAppState | undefined>(undefined);
export const AppStateProvider = ({children}: {children: ReactNode}) => {
  const [loginState, setLoginState] = useState<LoginState>("notLoggedIn");
  const [userInfo, setUserInfo] = useState<AuthUserInfo | null>(null);
  const [userId, setUserId] = useState("");
  const [username, setUsername] = useState("");
  const [loaded, setLoaded] = useState(false);
  const started = useRef(false);
  const {language, setLanguage} = useTranslation();

  useEffect(() => {
    if (loginState === "notLoggedIn") setUserInfo(null);
  }, [loginState]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    // The local test Misskey returns with its one-time session instead of an OAuth code.
    const localSession = localMisskeyOrigin ? params.get("session") : null;
    const code = params.get("code") ?? localSession;
    const state = params.get("state") ?? localSession;
    const issuer = params.get("iss") ?? (localSession ? localMisskeyOrigin : null);
    if (params.get("lang")) setLanguage(params.get("lang")!.substring(0, 2) as Language);
    if (params.get("userId")) setUserId(params.get("userId")!);
    if (params.get("username")) setUsername(params.get("username")!);
    if (params.get("link")) {
      localStorage.setItem("link", params.get("link")!);
      localStorage.setItem("linkType", params.get("linkType") ?? "GET");
    }
    window.history.replaceState({}, document.title, window.location.pathname === '/callback' ? '/' : window.location.pathname);

    async function initialize() {
      try {
        const session = await refresh();
        const profile = session.success ? await getUserInfo() : null;
        const user: AuthUserInfo | null = profile?.success ? profile.data : null;
        setUserInfo(user);
        setLoginState(user ? "loggedIn" : "notLoggedIn");
        if (code) {
          const linking = !!user && !user.linkingExistingAccount;
          const result = issuer === "https://misskey.resonite.love" || issuer === "https://misskey.grid-space.io" || (!!localMisskeyOrigin && issuer === localMisskeyOrigin)
            ? await (linking ? linkMisskey(code, state, issuer) : loginWithMisskey(code, state, issuer))
            : issuer === "https://discord.com"
              ? await (linking ? discordLink(code, state, issuer) : discordLogin(code, state, issuer))
              : {success: false, message: "認証元を確認できません。ログインをやり直してください。"};
          if (result.success) { location.reload(); return; }
          alert(result.message);
        }
        const destination = localStorage.getItem("link");
        if (user && !user.registrationPending && destination && !code) {
          const result = await claim(destination);
          if (result.success) {
            const type = localStorage.getItem("linkType");
            localStorage.removeItem("link");
            localStorage.removeItem("linkType");
            if (type === "REDIRECT") {
              const url = new URL(destination);
              url.searchParams.set("RLToken", result.token);
              location.href = url.href;
              return;
            }
            await fetch(destination, {method: type === "POST" ? "POST" : "GET",
              headers: {"Content-Type": "application/json", Authorization: "Bearer " + result.token}});
          } else alert(result.message);
        }
      } catch {
        alert("接続に失敗しました。もう一度お試しください。");
      } finally { setLoaded(true); }
    }
    void initialize();
  }, [setLanguage]);

  const loginReq = (id: string) => {
    loginRequest(id, language).then(result => {
      if (result.success) setLoginState("loginRequested");
      else alert(result.message);
    }).catch(() => alert("認証コードを送信できませんでした。"));
  };
  const login = (token: string) => {
    apiLogin(token).then(result => {
      if (result.success) location.reload();
      else alert(result.message);
    }).catch(() => alert("ログインに失敗しました。"));
  };
  return <AppStateContext.Provider value={{version: "0.0.1", loginState, setLoginState,
    userInfo, userId, setUserId, username, loaded, loginReq, login}}>{children}</AppStateContext.Provider>;
};
export const useAppState = () => {
  const context = useContext(AppStateContext);
  if (context === undefined) throw new Error("useAppState must be used within an AppStateProvider");
  return context;
};
