import {createServer} from 'node:http';

export function createOAuthMetadataServer(redirectUri) {
  let clientId;
  const callback = new URL(redirectUri);
  if (callback.protocol !== 'http:' || callback.hostname !== '127.0.0.1' || callback.pathname !== '/callback') {
    throw new Error('OAuth development callback must be loopback');
  }
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' || req.url !== '/client-metadata') {
      res.writeHead(404).end();
      return;
    }
    if (!clientId) { res.writeHead(503).end(); return; }
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({client_id: clientId, client_name: 'KokoAuth (local development)',
      client_uri: new URL('/', clientId).href, redirect_uris: [redirectUri]}));
  });
  return {server, setClientId(value) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.pathname !== '/client-metadata' || url.username || url.password || url.search || url.hash) {
      throw new Error('Expected a public HTTPS metadata URL');
    }
    clientId = url.href;
  }};
}
