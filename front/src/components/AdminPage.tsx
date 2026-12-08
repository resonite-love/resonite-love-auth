import {Fragment, useCallback, useEffect, useRef, useState, type FormEvent} from 'react';
import {Alert, Avatar, Box, Button, Container, Dialog, DialogActions, DialogContent, DialogTitle,
  Link, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography} from '@mui/material';
import {adminRequest, type AdminUser, type ServiceKey} from '../lib/admin.ts';
import {useAppState} from '../contexts/Application.tsx';

const date = (value: string | null) => value ? new Date(value).toLocaleString('ja-JP') : '—';
function CopyValue({value}: {value: string}) {
  const [message, setMessage] = useState('');
  return <Box sx={{overflowWrap: 'anywhere'}}><code>{value}</code>{' '}
    <Button size="small" onClick={() => void navigator.clipboard.writeText(value).then(() => setMessage('コピーしました'), () => setMessage('コピーできませんでした'))}>コピー</Button>
    {message && <Typography component="span" variant="caption" role="status">{message}</Typography>}
  </Box>;
}
function LinkedIdentities({user}: {user: AdminUser}) {
  const misskeyServices: Record<string, string> = {
    'https://misskey.grid-space.io': 'ぐりすぺMisskey',
    'https://misskey.resonite.love': 'Resonite.love Misskey',
  };
  const identities = [
    ...(user.resoniteUserId ? [{service: 'Resonite', id: user.resoniteUserId, username: null}] : []),
    ...(user.discordId ? [{service: 'Discord', id: user.discordId, username: null}] : []),
    ...user.misskeyAccounts.map(account => ({service: misskeyServices[account.origin] ?? new URL(account.origin).host,
      id: account.externalUserId, username: account.username ? `@${account.username}@${new URL(account.origin).host}` : null})),
  ];
  if (user.misskeyId && !user.misskeyAccounts.some(account =>
    account.origin === 'https://misskey.resonite.love' && account.externalUserId === user.misskeyId)) {
    identities.push({service: 'Resonite.love Misskey（旧）', id: user.misskeyId, username: null});
  }
  if (!identities.length) return <Typography variant="caption" color="text.secondary">なし</Typography>;
  return <Box component="dl" sx={{m: 0, display: 'grid', gridTemplateColumns: {xs: 'minmax(0, 1fr)', sm: 'max-content minmax(0, 1fr)'},
    columnGap: 1.5, rowGap: 0.5, fontSize: '0.75rem', lineHeight: 1.6, fontVariantNumeric: 'tabular-nums'}}>
    {identities.map(identity => <Fragment key={identity.service + ':' + identity.id}>
      <Box component="dt" sx={{color: 'text.secondary', overflowWrap: 'anywhere'}}>{identity.service}</Box>
      <Box component="dd" sx={{m: 0, minWidth: 0, overflowWrap: 'anywhere'}}>
        {identity.username && <Box component="span" sx={{display: 'block'}}>{identity.username}</Box>}
        <Box component="code" sx={{fontSize: 'inherit', color: identity.username ? 'text.secondary' : 'text.primary'}}>{identity.id}</Box>
      </Box>
    </Fragment>)}
  </Box>;
}
function UserDetails({user}: {user: AdminUser}) {
  return <Paper variant="outlined" sx={{p: {xs: 2, sm: 3}}}>
    <Stack direction="row" spacing={2} alignItems="center" sx={{mb: 3}}>
      <Avatar src={user.avatarDataUrl ?? undefined} alt="" sx={{width: 56, height: 56}}>{user.displayName?.slice(0, 1)}</Avatar>
      <Box><Typography component="h2" variant="h6">{user.displayName || '表示名なし'}</Typography>
        <Typography variant="body2" color="text.secondary">{user.registrationPending ? '登録手続き中' : '登録済み'} · {date(user.createdAt)}</Typography></Box>
    </Stack>
    <Stack component="dl" spacing={2} sx={{m: 0, '& dt': {color: 'text.secondary', fontSize: 13}, '& dd': {m: 0}}}>
      <div><dt>KokoAuth ID</dt><dd><CopyValue value={'koko_' + user.id}/></dd></div>
      <div><dt>Resonite</dt><dd>{user.resoniteUsername && <Typography variant="body2">{user.resoniteUsername}</Typography>}{user.resoniteUserId ? <CopyValue value={user.resoniteUserId}/> : '未連携'}</dd></div>
      <div><dt>Discord ID</dt><dd>{user.discordId ? <CopyValue value={user.discordId}/> : '未連携'}</dd></div>
      <div><dt>Misskey</dt><dd>{user.misskeyAccounts.length ? user.misskeyAccounts.map(account =>
        <Box key={account.origin} sx={{mb: 1}}><Typography variant="body2">@{account.username}@{new URL(account.origin).host}</Typography>
          <CopyValue value={account.externalUserId}/></Box>) : '未連携'}
        {user.misskeyId && <Typography variant="caption" component="p">旧れぞらぶ ID：{user.misskeyId}</Typography>}</dd></div>
      {user.aliases.length > 0 && <div><dt>統合前のKokoAuth ID</dt><dd>{user.aliases.map(id => <CopyValue key={id} value={'koko_' + id}/>)}</dd></div>}
    </Stack>
  </Paper>;
}

export function AdminPage() {
  const {userInfo} = useAppState();
  const detailId = window.location.pathname.startsWith('/_admin/users/') ? decodeURIComponent(window.location.pathname.slice('/_admin/users/'.length)) : '';
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [tab, setTab] = useState(0);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminUser | null>(null);
  const [keys, setKeys] = useState<ServiceKey[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [expires, setExpires] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<ServiceKey | null>(null);
  const [saving, setSaving] = useState(false);
  const loadController = useRef<AbortController | null>(null);
  const ownerId = userInfo?.id;
  useEffect(() => {
    const controller = new AbortController();
    setAllowed(null); setError('');
    adminRequest<{isAdmin: boolean}>('/me', {signal: controller.signal}).then(result => {
      if (!controller.signal.aborted) setAllowed(result.isAdmin);
    }).catch(e => {if (!controller.signal.aborted) setError(e.message);});
    return () => controller.abort();
  }, [ownerId]);
  const load = useCallback(async (cursor?: string) => {
    loadController.current?.abort();
    const controller = new AbortController(); loadController.current = controller;
    setLoading(true); setError('');
    try {
      if (detailId) {
        const value = await adminRequest<AdminUser>('/users/' + encodeURIComponent(detailId), {signal: controller.signal});
        if (!controller.signal.aborted) setDetail(value);
      } else if (tab === 0) {
        const params = new URLSearchParams({q: search}); if (cursor) params.set('cursor', cursor);
        const value = await adminRequest<{users: AdminUser[]; nextCursor: string | null}>('/users?' + params, {signal: controller.signal});
        if (!controller.signal.aborted) {setUsers(previous => cursor ? [...previous, ...value.users] : value.users); setNextCursor(value.nextCursor);}
      } else {
        const value = await adminRequest<ServiceKey[]>('/service-keys', {signal: controller.signal});
        if (!controller.signal.aborted) setKeys(value);
      }
    } catch (e) {if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '読み込めませんでした。');}
    finally {if (!controller.signal.aborted) setLoading(false);}
  }, [detailId, tab, search]);
  useEffect(() => {
    setUsers([]); setDetail(null); setKeys([]); setNextCursor(null);
    if (allowed) void load();
    return () => loadController.current?.abort();
  }, [allowed, load, ownerId]);
  const find = (event: FormEvent) => {event.preventDefault(); if (search === query) void load(); else setSearch(query);};
  async function createKey() {
    if (saving) return; setSaving(true); setError('');
    try {
      const result = await adminRequest<ServiceKey & {secret: string}>('/service-keys', {method: 'POST', body: JSON.stringify({name, expiresAt: expires ? new Date(expires).toISOString() : null})});
      setSecret(result.secret); setCreating(false); setName(''); setExpires(''); await load();
    } catch (e) {setError(e instanceof Error ? e.message : '発行できませんでした。');}
    finally {setSaving(false);}
  }
  async function revokeKey() {
    if (!revoke || saving) return; setSaving(true); setError('');
    try {await adminRequest('/service-keys/' + encodeURIComponent(revoke.id), {method: 'DELETE'}); setRevoke(null); await load();}
    catch (e) {setError(e instanceof Error ? e.message : '失効できませんでした。');}
    finally {setSaving(false);}
  }
  return <Container component="main" maxWidth="lg" sx={{py: 4}}>
    <Link href={detailId ? '/_admin' : '/'}>{detailId ? 'ユーザー一覧へ戻る' : 'アカウント設定へ戻る'}</Link>
    <Typography component="h1" variant="h4" sx={{mt: 2, mb: 3}}>{detailId ? 'ユーザーの詳細' : 'KokoAuth 管理'}</Typography>
    {error && <Alert severity="error" sx={{mb: 2}}>{error}</Alert>}
    {allowed === null && !error && <Typography role="status">管理権限を確認しています…</Typography>}
    {allowed === false && <Alert severity="info">このページを利用するには管理権限が必要です。</Alert>}
    {allowed && <>
      {!detailId && <Tabs value={tab} onChange={(_event, value: number) => setTab(value)} sx={{mb: 3}} aria-label="管理する項目">
        <Tab label="ユーザー"/><Tab label="プロフィール参照キー"/>
      </Tabs>}
      {detailId ? detail && <UserDetails user={detail}/> : tab === 0 ? <>
        <Box component="form" onSubmit={find} sx={{display: 'flex', gap: 1, mb: 3}}>
          <TextField fullWidth label="表示名・連携先のID・ユーザー名" value={query} onChange={e => setQuery(e.target.value)} inputProps={{maxLength: 256}}
            helperText="IDの一部でも検索できます。Misskeyは @ユーザー名@ドメイン も使えます。"/>
          <Button type="submit" variant="outlined" disabled={loading}>検索</Button>
        </Box>
        <TableContainer component={Paper} variant="outlined"><Table aria-label="KokoAuthユーザー一覧">
          <TableHead><TableRow><TableCell>ユーザー</TableCell><TableCell>連携先・ID</TableCell><TableCell>登録日</TableCell></TableRow></TableHead>
          <TableBody>{users.map(user => <TableRow key={user.id}>
            <TableCell sx={{verticalAlign: 'top'}}><Stack direction="row" spacing={1.5} alignItems="center"><Avatar src={user.avatarDataUrl ?? undefined} alt=""/>
              <Box><Link href={'/_admin/users/' + user.id}>{user.displayName || '表示名なし'}</Link>
                <Typography variant="caption" component="p" sx={{overflowWrap: 'anywhere'}}>koko_{user.id}</Typography>
                {user.registrationPending && <Typography variant="caption">登録手続き中</Typography>}</Box></Stack></TableCell>
            <TableCell sx={{verticalAlign: 'top'}}><LinkedIdentities user={user}/></TableCell>
            <TableCell sx={{whiteSpace: 'nowrap', verticalAlign: 'top'}}>{date(user.createdAt)}</TableCell>
          </TableRow>)}</TableBody></Table></TableContainer>
        {!loading && users.length === 0 && <Typography sx={{my: 3}}>該当するユーザーはいません。</Typography>}
        {nextCursor && <Button sx={{mt: 2}} disabled={loading} onClick={() => void load(nextCursor)}>さらに20件表示</Button>}
      </> : <>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={2} sx={{mb: 2}}>
          <Typography variant="body2">各IDから表示名・アイコンを照会する専用キーです。連携先情報や管理機能にはアクセスできません。</Typography>
          <Button variant="contained" sx={{whiteSpace: 'nowrap'}} onClick={() => {setCreating(true); setError('');}}>キーを発行</Button>
        </Stack>
        <TableContainer component={Paper} variant="outlined"><Table aria-label="プロフィール参照キー一覧">
          <TableHead><TableRow><TableCell>名前</TableCell><TableCell>状態</TableCell><TableCell>最終利用</TableCell><TableCell>有効期限</TableCell><TableCell>操作</TableCell></TableRow></TableHead>
          <TableBody>{keys.map(key => <TableRow key={key.id}>
            <TableCell>{key.name}<Typography variant="caption" component="p"><code>{key.prefix}…</code></Typography></TableCell>
            <TableCell>{key.revokedAt ? '失効済み' : key.expiresAt && new Date(key.expiresAt) <= new Date() ? '期限切れ' : '有効'}</TableCell>
            <TableCell>{date(key.lastUsedAt)}</TableCell><TableCell>{key.expiresAt ? date(key.expiresAt) : '期限なし'}</TableCell>
            <TableCell>{!key.revokedAt && <Button color="error" onClick={() => {setRevoke(key); setError('');}}>失効</Button>}</TableCell>
          </TableRow>)}</TableBody></Table></TableContainer>
        {!loading && keys.length === 0 && <Typography sx={{my: 3}}>参照キーはまだありません。「キーを発行」から作成できます。</Typography>}
      </>}
      {loading && <Typography role="status" sx={{my: 2}}>読み込んでいます…</Typography>}
    </>}
    <Dialog open={creating} onClose={() => {if (!saving) setCreating(false);}} fullWidth maxWidth="sm">
      <DialogTitle>プロフィール参照キーを発行</DialogTitle><DialogContent><Stack spacing={2} sx={{pt: 1}}>
        <TextField label="名前" value={name} onChange={e => setName(e.target.value)} inputProps={{maxLength: 80}} placeholder="例：🐘銀行"/>
        <TextField label="有効期限（任意）" type="datetime-local" value={expires} onChange={e => setExpires(e.target.value)} InputLabelProps={{shrink: true}}/>
        <Typography variant="body2">権限は profile:read（表示名・アイコンの参照）です。キー全体は発行直後に一度だけ表示します。</Typography>
        {error && <Alert severity="error">{error}</Alert>}
      </Stack></DialogContent><DialogActions><Button disabled={saving} onClick={() => setCreating(false)}>キャンセル</Button><Button disabled={saving || !name.trim()} onClick={() => void createKey()}>発行する</Button></DialogActions>
    </Dialog>
    <Dialog open={secret !== null} onClose={() => setSecret(null)} fullWidth maxWidth="sm">
      <DialogTitle>参照キーを発行しました</DialogTitle><DialogContent>
        <Typography sx={{mb: 2}}>このキーは再表示できません。連携サービスのサーバー設定に保存してください。</Typography>
        {secret && <CopyValue value={secret}/>}
      </DialogContent><DialogActions><Button onClick={() => setSecret(null)}>閉じる</Button></DialogActions>
    </Dialog>
    <Dialog open={revoke !== null} onClose={() => {if (!saving) setRevoke(null);}} fullWidth maxWidth="sm">
      <DialogTitle>参照キーを失効しますか？</DialogTitle><DialogContent>
        <Typography>「{revoke?.name}」でプロフィールを照会できなくなります。元には戻せません。</Typography>
        {error && <Alert severity="error" sx={{mt: 2}}>{error}</Alert>}
      </DialogContent><DialogActions><Button disabled={saving} onClick={() => setRevoke(null)}>キャンセル</Button><Button color="error" disabled={saving} onClick={() => void revokeKey()}>失効する</Button></DialogActions>
    </Dialog>
  </Container>;
}
