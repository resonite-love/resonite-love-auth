import {lazy, Suspense, useRef, useState} from "react";
import {discordOAuth, claimMisskeyLink, registrationAction} from "./api.ts";
import {Box, Button, Container, CssBaseline, Paper, TextField, Typography} from "@mui/material";
import {useTranslation} from "./contexts/Translation.tsx";
import {Header} from "./components/Header.tsx";
import {useAppState} from "./contexts/Application.tsx";
import UserSearch from "./components/UserSearch.tsx";
import {UserInfo} from "./components/UserInfo.tsx";
import {RegistrationPrompt} from './components/RegistrationPrompt.tsx';
import {appName, localMisskeyOrigin} from './config.ts';
const AdminPage = lazy(() => import('./components/AdminPage.tsx').then(module => ({default: module.AdminPage})));

function App() {
  const {loginState, setLoginState, loaded, userInfo, userId, loginReq, login, setUserId} = useAppState();
  const registrationPending = userInfo?.registrationPending === true;
  const linkingExisting = userInfo?.linkingExistingAccount === true;
  const {t} = useTranslation();
  const loginTokenRef = useRef<HTMLInputElement>(null);
  const [gridspaceLogo] = useState(() => {
    const variants = ['sakami', 'tekerets', 'sharuya', 'machiyoh', 'ningen'];
    return '/brand/gridspace-' + variants[Math.floor(Math.random() * variants.length)] + '.png';
  });
  const [resoniteSelected, setResoniteSelected] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    return query.has('userId') || query.has('username');
  });

  async function beginMisskey(origin: string) {
    const result = await claimMisskeyLink(origin);
    if (result.success) location.href = result.url;
    else alert(result.message);
  }

  if (!loaded) return <div>loading...</div>;

  if (loginState === "notLoggedIn" || loginState === "loginRequested" || registrationPending) return (
    <div style={{minHeight: "100vh", backgroundSize: "cover", backgroundColor: "rgba(0,0,0,0.7)"}}>
      <video autoPlay muted loop style={{
        position: "fixed", width: "100%", height: "100%", objectFit: "cover",
        transform: "translate(-50%, -50%)", zIndex: -1, left: "50%", top: "50%"
      }}>
        <source src="/bg.webm" type="video/webm"/>
      </video>
      <Header/>
      <Container component="main" maxWidth="xs" sx={{
        display: "flex", justifyContent: "center", minHeight: "calc(100vh - 48px)", alignItems: "center", py: 3
      }}>
        <Paper sx={{padding: "32px 24px", width: "100%", backgroundColor: "rgba(255,255,255,0.9)"}}>
          <CssBaseline/>
          <Box sx={{display: "flex", flexDirection: "column", alignItems: "center", gap: 2}}>
            <Typography component="h1" variant="h5">
              {loginState === "loginRequested" ? t.sentCode : linkingExisting ? '既存のアカウントでログイン' : appName}
            </Typography>
            <Box sx={{display: "flex", flexDirection: "column", width: "100%", gap: 1.5}}>
              {registrationPending && !linkingExisting ? <RegistrationPrompt/> : loginState === "loginRequested" ? <>
                <TextField type="text" placeholder="OneTimePassword" id="token" inputRef={loginTokenRef}/>
                <Button variant="contained" onClick={() => login(loginTokenRef.current?.value ?? "")}>{t.login}</Button>
                <Button onClick={() => loginReq(userId)}>{t.resendCode}</Button>
                <Button onClick={() => {setLoginState(userInfo ? "loggedIn" : "notLoggedIn"); setResoniteSelected(true);}}>戻る</Button>
              </> : resoniteSelected ? <>
                <Typography variant="body2">Resoniteのユーザーを選択してください。</Typography>
                <UserSearch setUserId={setUserId} defaultUserId={userId}/>
                <Button variant="contained" disabled={!userId} onClick={() => loginReq(userId)} sx={{textTransform: "none"}}>
                  {linkingExisting ? 'Resoniteでログイン' : t.loginViaResonite}
                </Button>
                <Button onClick={() => setResoniteSelected(false)}>ほかの方法でログイン</Button>
              </> : <>
                {linkingExisting && <Typography variant="body2">以前KokoAuthで使っていたログイン方法を選んでください。</Typography>}
                {[
                  {label: linkingExisting ? 'Resoniteでログイン' : t.loginViaResonite, logo: '/brand/resonite.png', background: '#302c3d', hover: '#443e55', color: '#ffffff',
                    action: () => setResoniteSelected(true)},
                  {label: t.loginViaDiscord, logo: '/brand/discord.svg', background: '#5865f2', hover: '#4752c4', color: '#ffffff',
                    action: () => void discordOAuth()},
                  {label: t.loginViaResoniteLove, logo: '/brand/resonite-love.png', background: '#4287f5', hover: '#3477e1', color: '#071a3a',
                    action: () => void beginMisskey('https://misskey.resonite.love')},
                  {label: linkingExisting ? 'ぐりすぺでログイン' : 'ぐりすぺでログイン・登録', logo: gridspaceLogo, background: '#86b300', hover: '#779f00', color: '#172600',
                    action: () => void beginMisskey('https://misskey.grid-space.io')},
                  ...(localMisskeyOrigin ? [{label: linkingExisting ? 'ローカルMisskeyでログイン（テスト用）' : 'ローカルMisskeyでログイン・登録（テスト用）',
                    logo: '/brand/local-test.svg', background: '#334155', hover: '#1e293b', color: '#ffffff',
                    action: () => void beginMisskey(localMisskeyOrigin)}] : []),
                ].map(({label, action, logo, background, hover, color}) => <Button key={label} variant="contained" fullWidth
                  sx={{minHeight: 56, px: 1.75, py: 1.25, display: 'grid', gridTemplateColumns: '32px 1fr', gap: 1.5,
                    textAlign: 'left', textTransform: 'none', fontWeight: 600, lineHeight: 1.4, boxShadow: 'none',
                    backgroundColor: background, color,
                    '&:hover': {backgroundColor: hover, boxShadow: 'none'},
                    '&.Mui-focusVisible': {outline: '3px solid #111827', outlineOffset: '3px'},
                  }} onClick={action}>
                  <Box component="img" src={logo} alt="" aria-hidden="true"
                    sx={{width: 32, height: 32, objectFit: 'contain', borderRadius: '4px'}}/>
                  <span>{label}</span>
                </Button>)}
              </>}
              {linkingExisting && <Button onClick={async () => {
                const result = await registrationAction('cancel');
                if (result.success) location.reload(); else alert(result.message);
              }}>確認画面に戻る</Button>}
            </Box>
          </Box>
        </Paper>
      </Container>
    </div>
  );

  return <><Header/><CssBaseline/>{window.location.pathname.startsWith('/_admin') ? <Suspense fallback={<Typography role="status" sx={{p: 3}}>管理画面を読み込んでいます…</Typography>}><AdminPage/></Suspense> : <UserInfo/>}</>;
}

export default App;
