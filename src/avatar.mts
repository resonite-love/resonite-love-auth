import sharp from 'sharp';
import type {Prisma} from '@prisma/client';

export const MAX_AVATAR_SIZE = 100 * 1024;
export class InvalidAvatar extends Error {}
export async function validateAvatar(value: unknown): Promise<string> {
  if (typeof value !== 'string' || value.length > MAX_AVATAR_SIZE) {
    throw new InvalidAvatar('アイコンは100KB以内にしてください。');
  }
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) throw new InvalidAvatar('PNG・JPEG・WebPの画像を選んでください。');
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.toString('base64') !== match[2]) throw new InvalidAvatar('画像データが正しくありません。');
  const signatureMatches = match[1] === 'png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : match[1] === 'jpeg' ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!signatureMatches) throw new InvalidAvatar('画像の形式が正しくありません。');
  try {
    const image = sharp(bytes, {limitInputPixels: 1024 * 1024, failOn: 'error'});
    const info = await image.metadata();
    if (info.format !== match[1] || !info.width || !info.height || (info.pages ?? 1) !== 1) {
      throw new InvalidAvatar('PNG・JPEG・WebPの静止画像を選んでください。');
    }
    if (info.width !== info.height || info.width > 256 || (info.orientation ?? 1) !== 1) {
      throw new InvalidAvatar('アイコンを256px以内の正方形に切り抜いてください。');
    }
    await image.raw().toBuffer();
    return value;
  } catch (error) {
    if (error instanceof InvalidAvatar) throw error;
    throw new InvalidAvatar('画像を読み込めませんでした。別の画像を選んでください。');
  }
}

export async function moveUserAvatar(tx: Prisma.TransactionClient, sourceId: string, targetId: string) {
  const existing = await tx.userAvatar.findUnique({where: {userId: targetId}, select: {userId: true}});
  if (!existing) await tx.userAvatar.updateMany({where: {userId: sourceId}, data: {userId: targetId}});
}
