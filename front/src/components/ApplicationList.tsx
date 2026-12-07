import {Box, Button, Card, Typography} from '@mui/material';
import {useEffect, useState} from 'react';
import {bankOrigin} from '../config';
import {getBankBalance, type BankBalance} from '../api';
import {formatBankBalance} from '../lib/bankBalance';

function BankCard() {
  const [balance, setBalance] = useState<BankBalance | {status: 'loading'}>({status: 'loading'});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setBalance({status: 'loading'});
    void getBankBalance(controller.signal).then(setBalance).catch(() => {
      if (!controller.signal.aborted) setBalance({status: 'unavailable'});
    });
    return () => controller.abort();
  }, [revision]);

  const message = balance.status === 'loading' ? '残高を確認中…'
    : balance.status === 'not_linked' ? '銀行でログインすると残高を表示できます'
      : balance.status === 'unavailable' ? '残高を取得できませんでした'
        : '残高は銀行で確認できます';

  return <Card variant="outlined" sx={{borderColor: '#e2e8f0', p: 2,
    display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1.5}}>
    <Box aria-hidden="true" sx={{width: 42, height: 42, borderRadius: 1.5, backgroundColor: '#fff5df',
      display: 'grid', placeItems: 'center', fontSize: 24, flexShrink: 0}}>🐘</Box>
    <Box sx={{flex: '1 1 180px', minWidth: 0}}>
      <Typography variant="subtitle2" sx={{fontWeight: 600}}>🐘銀行</Typography>
      <Box aria-live="polite">
        {balance.status === 'ready'
          ? <Typography component="p" sx={{fontWeight: 600, fontVariantNumeric: 'tabular-nums', mt: 0.25}}>
            残高 {formatBankBalance(balance.balance)} <Box component="span" sx={{fontSize: '0.8em'}}>🐘</Box>
          </Typography>
          : <Typography variant="caption" color="text.secondary">{message}</Typography>}
      </Box>
    </Box>
    <Box sx={{display: 'flex', gap: 0.5, flexShrink: 0}}>
      <Button size="small" disabled={balance.status === 'loading' || balance.status === 'disabled'}
        aria-label="銀行残高を更新" onClick={() => setRevision(value => value + 1)}>更新</Button>
      <Button component="a" href={new URL('/login', bankOrigin).href} target="_blank" rel="noopener noreferrer"
        variant="outlined" size="small" aria-label="🐘銀行を開く">開く</Button>
    </Box>
  </Card>;
}

export function ApplicationList() {
  return <Box component="section" aria-labelledby="applications-title" sx={{mt: 3}}>
    <Typography id="applications-title" component="h2" variant="h6" sx={{fontWeight: 600, mb: 1.5}}>アプリ</Typography>
    <Box sx={{display: 'grid', gap: 1.25}}>
      <BankCard />
    </Box>
  </Box>;
}
