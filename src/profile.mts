import {Router, json} from 'express';
import type {Request, RequestHandler, ErrorRequestHandler} from 'express';
import type {PrismaClient, User} from '@prisma/client';
import {InvalidAvatar, MAX_AVATAR_SIZE, validateAvatar} from './avatar.mjs';
import {canonicalUser} from './identity.mjs';

type ProfileRequest = Request & {profileUser?: User};
export function createProfileRouter(options: {prisma: PrismaClient; origin: string; getSession: (req: Request) => Promise<User | null>}) {
  const router = Router();
  const authenticated: RequestHandler = async (req: ProfileRequest, res, next) => {
    if (req.headers.origin && req.headers.origin !== new URL(options.origin).origin) return res.sendStatus(403);
    const user = await options.getSession(req);
    if (!user) return res.status(401).json({success: false, message: 'ログインしてください。'});
    req.profileUser = user;
    next();
  };
  router.patch('/user', authenticated, async (req: ProfileRequest, res) => {
    const user = req.profileUser!;
    const name = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    if (!name || [...name].length > 100 || [...name].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
      return res.status(400).json({success: false, message: '名前は1〜100文字、1行で入力してください。'});
    }
    try {
      const updated = await options.prisma.$transaction(async tx => {
        const result = await tx.user.update({where: {id: user.id}, data: {displayName: name}});
        await tx.log.create({data: {userId: user.id, type: 'updateDisplayName', data: {}}});
        return result;
      });
      return res.json({success: true, displayName: updated.displayName});
    } catch {
      return res.status(500).json({success: false, message: '名前を保存できませんでした。もう一度お試しください。'});
    }
  });
  router.put('/user/avatar', authenticated, json({limit: MAX_AVATAR_SIZE + 2048}), async (req: ProfileRequest, res) => {
    try {
      const dataUrl = await validateAvatar(req.body?.dataUrl);
      await options.prisma.$transaction(async tx => {
        const owner = await canonicalUser(tx, req.profileUser!.id);
        if (!owner) throw new Error('Missing user');
        await tx.$queryRawUnsafe('SELECT id FROM "User" WHERE id = $1 FOR UPDATE', owner.id);
        await tx.userAvatar.upsert({where: {userId: owner.id}, create: {userId: owner.id, dataUrl}, update: {dataUrl}});
        await tx.log.create({data: {userId: owner.id, type: 'updateAvatar', data: {}}});
      }, {isolationLevel: 'Serializable'});
      return res.json({success: true, avatarDataUrl: dataUrl});
    } catch (error) {
      return res.status(error instanceof InvalidAvatar ? 400 : 500)
        .json({success: false, message: error instanceof InvalidAvatar ? error.message : 'アイコンを保存できませんでした。もう一度お試しください。'});
    }
  });
  router.delete('/user/avatar', authenticated, async (req: ProfileRequest, res) => {
    try {
      await options.prisma.$transaction(async tx => {
        const owner = await canonicalUser(tx, req.profileUser!.id);
        if (!owner) throw new Error('Missing user');
        await tx.$queryRawUnsafe('SELECT id FROM "User" WHERE id = $1 FOR UPDATE', owner.id);
        await tx.userAvatar.deleteMany({where: {userId: owner.id}});
        await tx.log.create({data: {userId: owner.id, type: 'deleteAvatar', data: {}}});
      }, {isolationLevel: 'Serializable'});
      return res.json({success: true, avatarDataUrl: null});
    } catch {
      return res.status(500).json({success: false, message: 'アイコンを削除できませんでした。'});
    }
  });
  const bodyError: ErrorRequestHandler = (error, _req, res, next) => {
    if (error?.type === 'entity.too.large') return res.status(413).json({success: false, message: 'アイコンは100KB以内にしてください。'});
    if (error?.type === 'entity.parse.failed') return res.status(400).json({success: false, message: '画像データが正しくありません。'});
    next(error);
  };
  router.use(bodyError);
  return router;
}
