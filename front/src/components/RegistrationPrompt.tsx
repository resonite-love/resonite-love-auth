import {useState} from 'react';
import {Alert, Button, Typography} from '@mui/material';
import {registrationAction} from '../api.ts';

export function RegistrationPrompt() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function choose(action: 'start' | 'complete') {
    setBusy(true);
    setError('');
    try {
      const result = await registrationAction(action);
      if (result.success) { location.reload(); return; }
      setError(result.message);
    } catch { setError('接続に失敗しました。もう一度お試しください。'); }
    setBusy(false);
  }
  return <>
    <Typography>別のログイン方法で、KokoAuth（旧Resonite.love Auth）のアカウントを持っていますか？</Typography>
    <Typography variant="body2" color="text.secondary">
      以前のアカウントで認証すると、今回使ったログイン方法をそこに追加できます。
    </Typography>
    {error && <Alert severity="error">{error}</Alert>}
    <Button variant="contained" disabled={busy} onClick={() => void choose('start')}>はい、既存のアカウントに連携する</Button>
    <Button variant="outlined" disabled={busy} onClick={() => void choose('complete')}>いいえ、このまま登録する</Button>
  </>;
}
