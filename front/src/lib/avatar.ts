import type {Area} from 'react-easy-crop';

export async function cropAvatar(source: string, crop: Area): Promise<string> {
  const image = new Image();
  image.src = source;
  await image.decode();
  if (crop.width < 1 || crop.height < 1) throw new Error('切り抜く範囲を選んでください。');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('画像を処理できませんでした。');
  for (const size of [256, 192, 128]) {
    canvas.width = size;
    canvas.height = size;
    context.clearRect(0, 0, size, size);
    context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, size, size);
    for (const quality of [0.88, 0.75, 0.6]) {
      const dataUrl = canvas.toDataURL('image/webp', quality);
      if (dataUrl.length <= 100 * 1024) return dataUrl;
    }
  }
  throw new Error('100KB以内に圧縮できませんでした。別の画像を選んでください。');
}
