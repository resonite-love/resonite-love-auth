import {useEffect, useState} from 'react';
import {Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography} from '@mui/material';
import {login, loginRequest} from '../api.ts';
import {useTranslation} from '../contexts/Translation.tsx';
import UserSearch from './UserSearch.tsx';

export function ResoniteLinkDialog({open, onClose}: {open: boolean; onClose: () => void}) {
  const [userId, setUserId] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const {language} = useTranslation();
  useEffect(() => {
    if (open) { setUserId(''); setCode(''); setSent(false); setError(''); }
  }, [open]);
  async function submit() {
    setBusy(true);
    setError('');
    try {
      const result = sent ? await login(code) : await loginRequest(userId, language, 'link');
      if (!result.success) setError(result.message);
      else if (sent) { location.reload(); return; }
      else setSent(true);
    } catch { setError('連携に失敗しました。もう一度お試しください。'); }
    setBusy(false);
  }
  return <Dialog open={open} onClose={() => {if (!busy) onClose();}} fullWidth maxWidth="xs">
    <DialogTitle>Resoniteを連携</DialogTitle>
    <DialogContent sx={{display: 'flex', flexDirection: 'column', gap: 2, pt: '8px !important'}}>
      {error && <Alert severity="error">{error}</Alert>}
      {sent ? <>
        <Typography variant="body2">Resoniteに届いた認証コードを入力してください。</Typography>
        <TextField autoFocus label="認証コード" value={code}
          onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          inputProps={{inputMode: 'numeric', maxLength: 6}}/>
      </> : <UserSearch setUserId={setUserId}/>}
    </DialogContent>
    <DialogActions sx={{px: 3, pb: 2}}>
      <Button disabled={busy} onClick={onClose}>キャンセル</Button>
      <Button variant="contained" disabled={busy || (sent ? code.length !== 6 : !userId)} onClick={() => void submit()}>
        {sent ? '連携する' : '認証コードを送る'}
      </Button>
    </DialogActions>
  </Dialog>;
}
