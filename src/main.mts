import express, {Request} from 'express';
import cookieParser from 'cookie-parser';
import {PrismaClient, type User} from '@prisma/client'
import {importPKCS8, jwtVerify, SignJWT} from "jose"
import cors from 'cors';
import {Resonite} from 'resonite-client-beta';
import {createViteDevServer} from "./viteServer.mjs";
import {config} from 'dotenv';
import {createMisskeyRouter, LEGACY_ORIGIN, MISSKEY_ORIGINS} from './misskey.mjs';
import path from 'node:path';
import {canonicalUser, findIdentityUser, linkedIdentities} from './identity.mjs';
import {reconcileBank} from './bank.mjs';
import {createServer} from 'node:http';
import {localDevelopmentApi, localDevelopmentConfig} from './localDevelopment.mjs';
import {RegistrationFlow} from './registration.mjs';
import {createOtherLogins} from './otherLogins.mjs';
import {createProfileRouter} from './profile.mjs';
import {createBankBalanceRouter} from './bankBalance.mjs';
import {createDirectoryRouter, isAdministrator} from './directory.mjs';

if (process.env.LOCAL_DEV_MODE !== '1') config()
const localDevelopment = localDevelopmentConfig(process.env);

interface RequestWithUser extends Request {
  user?: User
}

if (!localDevelopment.enabled && (!process.env.RESONITE_USERNAME || !process.env.RESONITE_PASSWORD)) {
  throw new Error('RESONITE_USERNAME or RESONITE_PASSWORD not set')
}

if (!localDevelopment.enabled && (!process.env.DISCORD_CLIENT_ID || !process.env.DISCORD_CLIENT_SECRET)) {
  throw new Error('DISCORD_CLIENT_ID or DISCORD_CLIENT_SECRET not set')
}

if (!process.env.PRIVATE_KEY || !process.env.PUBLIC_KEY) {
  throw new Error('PRIVATE_KEY or PRIVATE_KEY not set')
}

if (!process.env.PUBLIC_URL) {
  throw new Error('PUBLIC_URL not set')
}



const clientId = localDevelopment.enabled ? localDevelopment.clientId : process.env.PUBLIC_URL;
const redirectUri = new URL('/callback', process.env.PUBLIC_URL).href;

const privateKey = await importPKCS8(process.env.PRIVATE_KEY, "EdDSA")

const resonite = new Resonite()
const resoniteEnabled = Boolean(process.env.RESONITE_USERNAME && process.env.RESONITE_PASSWORD);
const discordEnabled = Boolean(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET);
if (resoniteEnabled) {
  const log = console.log;
  const error = console.error;
  // The legacy client logs negotiation credentials; suppress them during local startup.
  if (localDevelopment.enabled) { console.log = () => {}; console.error = () => {}; }
  try {
    await resonite.login({username: process.env.RESONITE_USERNAME!, password: process.env.RESONITE_PASSWORD!});
  } catch {
    throw new Error('Could not connect the Resonite authentication client');
  } finally { console.log = log; console.error = error; }
  if (localDevelopment.enabled) console.log('Resonite authentication client connected');
}
const prisma = new PrismaClient()
const app = express();
const parseJson = express.json();
app.use((req, res, next) => req.path === '/api/user/avatar' ? next() : parseJson(req, res, next));
app.use(cookieParser())
app.use(express.urlencoded({extended: true}));
app.use(cors())
if (localDevelopment.enabled) app.use('/api', localDevelopmentApi(localDevelopment.origin, {resonite: resoniteEnabled, discord: discordEnabled}, localDevelopment.bankOrigin));

if (process.env.NODE_ENV === "production") {
  app.use(express.static('front/dist'))
}


async function getSessionUser(req: Request): Promise<User | null> {
  try {
    const token = req.cookies?.refresh_token;
    if (typeof token !== 'string') return null;
    const {payload} = await jwtVerify(token, privateKey, {algorithms: ['EdDSA']});
    if (payload.long !== true || typeof payload.id !== 'string') return null;
    return await canonicalUser(prisma, payload.id);
  } catch { return null; }
}
const reconcileAccounts = localDevelopment.enabled && !localDevelopment.bankOrigin ? async () => {} : reconcileBank;
const registration = new RegistrationFlow({prisma, origin: process.env.PUBLIC_URL, getSession: getSessionUser, reconcileBank: reconcileAccounts});
const checkTokenMiddleware = async (req: RequestWithUser, res: express.Response, next: express.NextFunction) => {
  const user = await getSessionUser(req);
  if (!user) return res.status(401).json({success: false, message: 'ログインしてください。'});
  req.user = user;
  next();
};
app.use('/api', createProfileRouter({prisma, origin: process.env.PUBLIC_URL, getSession: getSessionUser}));
app.use('/api', createDirectoryRouter({prisma, origin: process.env.PUBLIC_URL, getSession: getSessionUser}));
app.use('/api', createBankBalanceRouter({origin: process.env.PUBLIC_URL, getSession: getSessionUser,
  bankOrigin: localDevelopment.enabled ? localDevelopment.bankOrigin : process.env.BANK_ORIGIN ?? 'https://zoubank.resonite.love'}));
app.post('/api/registration/start', checkTokenMiddleware, registration.start);
app.post('/api/registration/complete', checkTokenMiddleware, registration.complete);
app.post('/api/registration/cancel', checkTokenMiddleware, (req, res) => {
  if (req.headers.origin && req.headers.origin !== new URL(process.env.PUBLIC_URL!).origin) return res.sendStatus(403);
  registration.cancel(req, res);
  return res.json({success: true});
});
app.use('/api', createOtherLogins({prisma, origin: process.env.PUBLIC_URL, registration,
  getSession: getSessionUser, generateLongToken, resonite,
  discord: {clientId: process.env.DISCORD_CLIENT_ID ?? '', clientSecret: process.env.DISCORD_CLIENT_SECRET ?? ''}}));

app.get("/api/publickey", (_, res) => {
  res.json({
    success: true,
    key: process.env.PUBLIC_KEY,
    alg: "EdDSA"
  })
})

app.post('/api/refresh', checkTokenMiddleware, async (req: RequestWithUser, res) => {

  const user = req.user

  if (!user) {
    res.status(400).json({
      success: false,
      message: "ユーザーが見つかりません User not found"
    })
    return
  }

  await prisma.log.create({
    data: {
      user: {
        connect: {
          id: user.id
        }
      },
      type: "refresh",
      data: {}
    }
  })


  const jwt = await generateLongToken(user)

  res.cookie("refresh_token", jwt, {
    httpOnly: true,
  }).json({
    success: true
  })
})

app.get("/api/claim", checkTokenMiddleware, async (req: RequestWithUser, res) => {
  const user = req.user
  const link = req.query.link as string

  if (!user) {
    res.status(500).json({
      success: false,
      message: "ユーザーが見つかりません"
    })
    return
  }

  if (user.registrationPending) return res.status(409).json({success: false, message: '先にKokoAuthの登録を完了してください。'});

  await prisma.log.create({
    data: {
      user: {
        connect: {
          id: user.id
        }
      },
      type: "claim",
      data: {}
    }
  })

  const jwt = await generateShortToken(user, link)

  res.json({
    success: true,
    token: jwt
  })
  return
})

app.post("/api/logout", async (req, res) => {
  registration.cancel(req, res);
  res.clearCookie("refresh_token").json({
    success: true,
  })
  return
})

app.get("/api/user", checkTokenMiddleware, async (req: RequestWithUser, res) => {
  const user = req.user!
  const misskeyAccounts = await prisma.misskeyAccount.findMany({where: {userId: user.id}, select: {origin: true, externalUserId: true, username: true}});
  const avatar = await prisma.userAvatar.findUnique({where: {userId: user.id}, select: {dataUrl: true}});
  return res.set('Cache-Control', 'private, no-store').json({success: true, data: {...user, misskeyAccounts,
    avatarDataUrl: avatar?.dataUrl ?? null, isAdmin: await isAdministrator(prisma, user), linkingExistingAccount: registration.isLinking(req, user)}})
})

app.get("/api/user/search", async (req, res) => {
  const misskeyId = req.query.misskeyId;
  const origin = typeof req.query.misskeyHost === 'string' ? req.query.misskeyHost : LEGACY_ORIGIN;
  if (typeof misskeyId !== 'string' || !misskeyId || !(MISSKEY_ORIGINS as readonly string[]).includes(origin)) return res.status(400).json({success: false});
  let user;
  try {
    const identities = await linkedIdentities({origin, userId: misskeyId, username: ''});
    user = await findIdentityUser(prisma, identities);
  } catch {
    return res.status(503).json({success: false, message: 'アカウントの紐づきを確認できません。しばらく待って再読み込みしてください。'});
  }
  if (!user) return res.json({success: false, message: "ユーザーが見つかりません"});
  return res.json({success: true, data: user});
});

app.use('/api/oauth/misskey', createMisskeyRouter({prisma, clientId, redirectUri, checkToken: checkTokenMiddleware, generateLongToken,
  reconcileBank: reconcileAccounts, registration}));

const userSearchCache: Record<string, any> = {}
app.get("/api/proxy/resonite/users", async (req, res) => {
  // https://api.resonite.com/users/?name=yoshi
  const name = req.query.name as string

  if (userSearchCache[name]) {
    return res.json(userSearchCache[name])
  }

  const result = await fetch(`https://api.resonite.com/users/?name=${name}`)
  let data = await result.json()

  data = data.sort((a: any, b: any) => {
    if (a.profile?.iconUrl && b.profile?.iconUrl) {
      return 0
    }
    if (a.profile?.iconUrl) {
      return -1
    }
    return 1
  })

  userSearchCache[name] = data

  setTimeout(() => {
    delete userSearchCache[name]
  }, 1000 * 60 * 30)

  return res.json(data)
})

const userInfoCache: Record<string, any> = {}
app.get("/api/proxy/resonite/users/:userId", async (req, res) => {
  const userId = req.params.userId

  console.log(userId)

  if (userInfoCache[userId]) {
    return res.json(userInfoCache[userId])
  }

  const result = await fetch(`https://api.resonite.com/users/${userId}`)
  const data = await result.json()

  userInfoCache[userId] = data

  setTimeout(() => {
    delete userInfoCache[userId]
  }, 1000 * 60 * 30)

  return res.json(data)
})

if (process.env.NODE_ENV === 'production') app.get('/callback', (_, res) => res.sendFile(path.resolve('front/dist/index.html')));
if (process.env.NODE_ENV === 'production') app.get(['/_admin', '/_admin/users/:id'], (_, res) => res.sendFile(path.resolve('front/dist/index.html')));
app.get('/healthz', (_, res) => res.json({ok: true}));

const server = createServer(app);
if (process.env.NODE_ENV !== 'production') {
  const {app: viteApp, vite} = await createViteDevServer('./front', server);
  app.use(viteApp);
  server.on('close', () => { void vite.close(); });
}
const port = Number(process.env.PORT ?? 3000);
server.listen(port, localDevelopment.enabled ? '127.0.0.1' : undefined, () => {
  console.log(`Server is running on ${localDevelopment.enabled ? 'http://127.0.0.1:' : 'port '}${port}`);
})

async function generateLongToken(user: User) {
  const jwt = await new SignJWT({...user, long: true})
    .setProtectedHeader({alg: 'EdDSA'})
    .setExpirationTime('30d')
    .sign(privateKey)

  return jwt
}

const generateShortToken = async (user: User, link: string = "NO_CONTAIN_LINK") => {
  // linkからドメインを取得
  let aud = new URL(link).origin
  if (!aud) {
    aud = "NO_CONTAIN_LINK"
  }

  const aliases = await prisma.userAlias.findMany({where: {userId: user.id}, select: {id: true}});
  return await new SignJWT({...user, authUserIds: aliases.map(alias => alias.id)})
    .setProtectedHeader({alg: 'EdDSA'})
    .setAudience(aud)
    .setExpirationTime('60s')
    .sign(privateKey)
}

// catch unhandledRejection
process.on('unhandledRejection', (err) => {
  // restart
  console.error(err)
  process.exit(1)
})
