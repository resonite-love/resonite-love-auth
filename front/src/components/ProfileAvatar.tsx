import {useCallback, useEffect, useState} from 'react';
import {Alert, Avatar, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Slider, Typography} from '@mui/material';
import Cropper from 'react-easy-crop';
import type {Area} from 'react-easy-crop';
import {deleteAvatar, saveAvatar} from '../api.ts';
import {cropAvatar} from '../lib/avatar.ts';

export function ProfileAvatar({dataUrl, name}: {dataUrl?: string | null; name: string}) {
  const [avatar, setAvatar] = useState(dataUrl ?? null);
  const [source, setSource] = useState<string | null>(null);
  const [crop, setCrop] = useState({x: 0, y: 0});
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const onCropComplete = useCallback((_percent: Area, pixels: Area) => setArea(pixels), []);
  useEffect(() => {setAvatar(dataUrl ?? null);}, [dataUrl]);
  useEffect(() => () => {if (source) URL.revokeObjectURL(source);}, [source]);

  function select(file?: File) {
    if (!file) return;
    setError('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('PNG・JPEG・WebPの画像を選んでください。');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('読み込む画像は10MB以内にしてください。');
      return;
    }
    setCrop({x: 0, y: 0});
    setZoom(1);
    setArea(null);
    setSource(URL.createObjectURL(file));
  }
  async function save() {
    if (!source || !area) return;
    setBusy(true);
    setError('');
    try {
      const result = await saveAvatar(await cropAvatar(source, area));
      if (!result.success) throw new Error(result.message);
      setAvatar(result.avatarDataUrl);
      setSource(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'アイコンを保存できませんでした。'); }
    setBusy(false);
  }
  async function remove() {
    setBusy(true);
    setError('');
    try {
      const result = await deleteAvatar();
      if (!result.success) throw new Error(result.message);
      setAvatar(null);
    } catch { setError('アイコンを削除できませんでした。'); }
    setBusy(false);
  }

  return <>
    <Box sx={{display: 'flex', alignItems: 'center', gap: 2, mt: 1, mb: 2}}>
      <Avatar src={avatar ?? undefined} alt={name} sx={{width: 72, height: 72, fontSize: 28}}>
        {[...name][0]}
      </Avatar>
      <Box>
        <Button component="label" size="small" disabled={busy} sx={{display: 'block', px: 0}}>
          アイコンを変更
          <input type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={event => {
            select(event.target.files?.[0]);
            event.target.value = '';
          }}/>
        </Button>
        {avatar && <Button size="small" disabled={busy} onClick={() => void remove()} sx={{px: 0, color: 'text.secondary'}}>
          アイコンを削除
        </Button>}
      </Box>
    </Box>
    {error && !source && <Alert severity="error" sx={{mb: 2}}>{error}</Alert>}
    <Dialog open={source !== null} onClose={() => {if (!busy) setSource(null);}} fullWidth maxWidth="xs">
      <DialogTitle>アイコンを切り抜く</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{mb: 2}}>画像をドラッグして、表示する範囲を調整してください。</Typography>
        <Box sx={{position: 'relative', width: '100%', aspectRatio: '1', bgcolor: '#111827', borderRadius: 1, overflow: 'hidden'}}>
          {source && <Cropper image={source} crop={crop} zoom={zoom} aspect={1}
            onCropChange={setCrop} onZoomChange={setZoom} onCropComplete={onCropComplete}
            onMediaLoaded={() => setError('')}/>}
        </Box>
        <Typography variant="caption" sx={{display: 'block', mt: 2}}>拡大・縮小</Typography>
        <Slider aria-label="画像の拡大率" min={1} max={3} step={0.01} value={zoom}
          onChange={(_event, value) => setZoom(value as number)} disabled={busy}/>
        <Typography variant="caption" color="text.secondary">正方形に切り抜き、100KB以内に圧縮して保存します。</Typography>
        {error && <Alert severity="error" sx={{mt: 1}}>{error}</Alert>}
      </DialogContent>
      <DialogActions sx={{px: 3, pb: 2}}>
        <Button disabled={busy} onClick={() => setSource(null)}>キャンセル</Button>
        <Button variant="contained" disabled={busy || !area} onClick={() => void save()}>{busy ? '保存中…' : '保存'}</Button>
      </DialogActions>
    </Dialog>
  </>;
}
