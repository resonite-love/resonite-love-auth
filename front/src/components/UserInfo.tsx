import {Alert, Avatar, Box, Button, Card, CardActions, CardContent, Container, TextField, Typography} from '@mui/material';
import {useEffect, useState} from 'react';
import {useAppState} from '../contexts/Application.tsx';
import {claimMisskeyLink, discordOAuth, discordUnlink, getResoniteUserByUserId, logout, unlinkMisskey, unlinkResonite, updateDisplayName} from '../api.ts';
import {parseResDB, ResoniteUser} from '../lib/share.ts';
import {useTranslation} from '../contexts/Translation.tsx';
import {appName, localMisskeyOrigin} from '../config.ts';
import {ResoniteLinkDialog} from './ResoniteLinkDialog.tsx';
import {ProfileAvatar} from './ProfileAvatar.tsx';
import {ApplicationList} from './ApplicationList.tsx';

export const UserInfo = () => {
  const {userInfo, setLoginState} = useAppState();
  const {t} = useTranslation();
  const [resoniteUser, setResoniteUser] = useState<ResoniteUser | null>(null);
  const [linkResonite, setLinkResonite] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [gridspaceLogo] = useState(() => {
    const variants = ['sakami', 'tekerets', 'sharuya', 'machiyoh', 'ningen'];
    return '/brand/gridspace-' + variants[Math.floor(Math.random() * variants.length)] + '.png';
  });
  useEffect(() => {
    let active = true;
    setResoniteUser(null);
    if (userInfo?.resoniteUserId) {
      getResoniteUserByUserId(userInfo.resoniteUserId).then(result => {
        if (active && result?.id) setResoniteUser(result);
      }).catch(() => {});
    }
    return () => {active = false;};
  }, [userInfo?.resoniteUserId]);
  if (!userInfo) return <div>loading...</div>;

  const legacy = userInfo.misskeyAccounts?.find(account => account.origin === 'https://misskey.resonite.love');
  const grid = userInfo.misskeyAccounts?.find(account => account.origin === 'https://misskey.grid-space.io');
  const local = localMisskeyOrigin ? userInfo.misskeyAccounts?.find(account => account.origin === localMisskeyOrigin) : undefined;
  const displayName = userInfo.displayName || resoniteUser?.username || appName;
  const authId = `koko_${userInfo.id}`;
  async function copyAuthId() {
    try {
      await navigator.clipboard.writeText(authId);
      setCopyStatus('copied');
    } catch { setCopyStatus('error'); }
  }
  async function action(key: string, request: () => Promise<{success: boolean; message?: string; url?: string}>) {
    setBusy(key);
    setError('');
    try {
      const result = await request();
      if (!result.success) setError(result.message || '連携を変更できませんでした。');
      else if (result.url) { location.href = result.url; return; }
      else { location.reload(); return; }
    } catch { setError('接続に失敗しました。もう一度お試しください。'); }
    setBusy(null);
  }
  async function saveName() {
    setBusy('name');
    setNameError('');
    try {
      const result = await updateDisplayName(name);
      if (result.success) { location.reload(); return; }
      setNameError(result.message);
    } catch { setNameError('名前を保存できませんでした。'); }
    setBusy(null);
  }
  const providers = [
    {key: 'resonite', title: 'Resonite', logo: '/brand/resonite.png', color: '#302c3d',
      linked: !!userInfo.resoniteUserId, detail: resoniteUser?.username || userInfo.resoniteUserId,
      action: () => userInfo.resoniteUserId ? void action('resonite', unlinkResonite) : setLinkResonite(true)},
    {key: 'discord', title: 'Discord', logo: '/brand/discord.svg', color: '#5865f2',
      linked: !!userInfo.discordId, detail: userInfo.discordId ? 'ID: ' + userInfo.discordId : null,
      action: () => void action('discord', userInfo.discordId ? discordUnlink : () => discordOAuth('link'))},
    {key: 'legacy', title: 'Resonite.love', logo: '/brand/resonite-love.png', color: '#4287f5',
      linked: !!(legacy || userInfo.misskeyId), detail: legacy ? '@' + legacy.username + '@' + new URL(legacy.origin).hostname
        : userInfo.misskeyId ? 'ID: ' + userInfo.misskeyId + '@misskey.resonite.love' : null,
      action: () => void action('legacy', () => legacy || userInfo.misskeyId ? unlinkMisskey() : claimMisskeyLink('https://misskey.resonite.love', 'link'))},
    {key: 'grid', title: 'ぐりすぺミスキー', logo: gridspaceLogo, color: '#86b300',
      linked: !!grid, detail: grid ? '@' + grid.username + '@' + new URL(grid.origin).hostname : null,
      action: () => void action('grid', () => grid ? unlinkMisskey('https://misskey.grid-space.io') : claimMisskeyLink('https://misskey.grid-space.io', 'link'))},
    ...(localMisskeyOrigin ? [{key: 'local', title: 'ローカルMisskey（テスト用）', logo: '/brand/local-test.svg', color: '#334155',
      linked: !!local, detail: local ? '@' + local.username + '@' + new URL(local.origin).host : null,
      action: () => void action('local', () => local ? unlinkMisskey(localMisskeyOrigin) : claimMisskeyLink(localMisskeyOrigin, 'link'))}] : []),
  ];

  return <Container component="main" maxWidth="lg" sx={{py: 3}}>
    <Box sx={{display: 'grid', gridTemplateColumns: {xs: '1fr', md: '300px minmax(0, 1fr)'}, gap: 3, alignItems: 'start'}}>
      <Card variant="outlined" sx={{borderColor: '#e2e8f0'}}>
        <CardContent sx={{p: 3}}>
          <Typography variant="overline" color="text.secondary">プロフィール</Typography>
          <ProfileAvatar dataUrl={userInfo.avatarDataUrl} name={displayName}/>
          {editingName ? <Box component="form" onSubmit={event => {event.preventDefault(); void saveName();}} sx={{mt: 1}}>
            <TextField fullWidth autoFocus label="表示名" value={name} disabled={busy !== null}
              onChange={event => setName(event.target.value)} inputProps={{maxLength: 100}}
              error={!!nameError} helperText={nameError || ([...name].length + ' / 100')}/>
            <Box sx={{display: 'flex', gap: 1, mt: 1}}>
              <Button type="submit" variant="contained" disabled={busy !== null || !name.trim()}>保存</Button>
              <Button disabled={busy !== null} onClick={() => {setEditingName(false); setNameError('');}}>キャンセル</Button>
            </Box>
          </Box> : <>
            <Typography variant="h6" sx={{fontWeight: 600, overflowWrap: 'anywhere', mt: 0.5}}>{displayName}</Typography>
            <Button size="small" sx={{px: 0, mt: 0.5}} onClick={() => {setName(userInfo.displayName || displayName); setEditingName(true);}}>
              名前を変更
            </Button>
          </>}
          <Box sx={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', mt: 2, gap: 1}}>
            <Typography variant="caption" color="text.secondary">{appName} ID</Typography>
            <Button size="small" aria-label={appName + ' IDをコピー'} onClick={() => void copyAuthId()}>
              {copyStatus === 'copied' ? 'コピー済み' : 'コピー'}
            </Button>
          </Box>
          <Typography variant="body2" sx={{fontFamily: 'monospace', overflowWrap: 'anywhere', userSelect: 'all', mt: 0.5}}>{authId}</Typography>
          {copyStatus === 'error' && <Typography variant="caption" color="error" role="status">
            コピーできませんでした。IDを選択してコピーしてください。
          </Typography>}
        </CardContent>
        <CardActions sx={{px: 3, pb: 3, pt: 0}}>
          <Button variant="outlined" disabled={busy !== null} onClick={async () => {
            const result = await logout();
            if (result.success) setLoginState('notLoggedIn');
          }}>{t.logout}</Button>
        </CardActions>
      </Card>

      <Box sx={{minWidth: 0}}>
        <Typography component="h1" variant="h5" sx={{fontWeight: 600, mb: 2}}>{t.linkSettings}</Typography>
        {error && <Alert severity="error" sx={{mb: 2}}>{error}</Alert>}
        <Box sx={{display: 'grid', gridTemplateColumns: {xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))'}, gap: 1.25}}>
          {providers.map(provider => <Card key={provider.key} variant="outlined"
            sx={{borderColor: '#e2e8f0', minWidth: 0}}>
            <Box sx={{p: 1.5, display: 'flex', alignItems: 'flex-start', gap: 1.25}}>
              <Box sx={{width: 30, height: 30, borderRadius: 1, backgroundColor: provider.color, display: 'grid', placeItems: 'center', flexShrink: 0}}>
                <Box component="img" src={provider.logo} alt="" sx={{width: 22, height: 22, objectFit: 'contain', borderRadius: 0.5}}/>
              </Box>
              <Box sx={{minWidth: 0, flex: 1}}>
                <Typography component="h2" variant="body2" sx={{fontWeight: 600}}>{provider.title}</Typography>
                <Typography variant="caption" sx={{display: 'block', mt: 0.25, color: provider.linked ? '#25613c' : 'text.secondary'}}>
                  {provider.linked ? t.linked : t.noLinked}
                </Typography>
                {provider.detail && <Typography variant="caption" sx={{display: 'block', overflowWrap: 'anywhere', color: 'text.secondary'}}>{provider.detail}</Typography>}
              </Box>
              <Button size="small" disabled={busy !== null} onClick={provider.action}
                aria-label={provider.title + (provider.linked ? 'との連携を解除' : 'を連携')}
                sx={{minWidth: 40, p: 0.5, flexShrink: 0, color: provider.linked ? 'text.secondary' : 'primary.main'}}>
                {provider.linked ? '解除' : '連携'}
              </Button>
            </Box>
            {provider.key === 'resonite' && resoniteUser && <Box component="details" sx={{px: 1.5, pb: 1.5, color: 'text.secondary', fontSize: '0.8rem'}}>
              <Box component="summary" sx={{cursor: 'pointer'}}>アカウント情報</Box>
              <Box sx={{display: 'flex', gap: 1, alignItems: 'center', my: 1}}>
                <Avatar src={resoniteUser.profile?.iconUrl ? parseResDB(resoniteUser.profile.iconUrl) : undefined} sx={{width: 28, height: 28}}/>
                <Typography variant="caption" sx={{overflowWrap: 'anywhere'}}>{resoniteUser.id}</Typography>
              </Box>
              <Typography variant="caption" component="div">Resonite {t.registeredDate}: {new Date(resoniteUser.registrationDate).toLocaleDateString()}</Typography>
              {resoniteUser.migratedData && <Typography variant="caption" component="div">
                NeosVR {t.registeredDate}: {new Date(resoniteUser.migratedData.registrationDate).toLocaleDateString()}
              </Typography>}
            </Box>}
          </Card>)}
        </Box>
        <ApplicationList/>
      </Box>
    </Box>
    <ResoniteLinkDialog open={linkResonite} onClose={() => setLinkResonite(false)}/>
  </Container>;
};
