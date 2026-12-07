import {Box, Button, Card, Typography} from '@mui/material';

const applications = [
  {name: '🐘銀行', description: 'ポイントの管理', href: 'https://zoubank.resonite.love/login', icon: '🐘'},
];

export function ApplicationList() {
  return <Box component="section" aria-labelledby="applications-title" sx={{mt: 3}}>
    <Typography id="applications-title" component="h2" variant="h6" sx={{fontWeight: 600, mb: 1.5}}>アプリ</Typography>
    <Box sx={{display: 'grid', gap: 1.25}}>
      {applications.map(application => <Card key={application.href} variant="outlined"
        sx={{borderColor: '#e2e8f0', p: 2, display: 'flex', alignItems: 'center', gap: 1.5}}>
        <Box aria-hidden="true" sx={{width: 42, height: 42, borderRadius: 1.5, backgroundColor: '#fff5df',
          display: 'grid', placeItems: 'center', fontSize: 24, flexShrink: 0}}>{application.icon}</Box>
        <Box sx={{flex: 1, minWidth: 0}}>
          <Typography variant="subtitle2" sx={{fontWeight: 600}}>{application.name}</Typography>
          <Typography variant="caption" color="text.secondary">{application.description}</Typography>
        </Box>
        <Button component="a" href={application.href} target="_blank" rel="noopener noreferrer"
          variant="outlined" size="small" aria-label={application.name + 'を開く'}>開く</Button>
      </Card>)}
    </Box>
  </Box>;
}
