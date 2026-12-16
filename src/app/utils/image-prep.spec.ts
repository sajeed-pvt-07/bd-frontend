import { fitWithin, jpegName, prepareImage } from './image-prep';

describe('image-prep', () => {
  it('caps the long side and never enlarges', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(1080, 1920)).toEqual({ width: 1080, height: 1920 });
    expect(fitWithin(3000, 6000, 1000)).toEqual({ width: 500, height: 1000 });
  });

  it('names the result .jpg', () => {
    expect(jpegName('IMG 2041.HEIC')).toBe('IMG 2041.jpg');
    expect(jpegName('cat.png')).toBe('cat.jpg');
    expect(jpegName('.png')).toBe('image.jpg');
  });

  it('turns an image into a smaller JPEG', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 150;
    canvas.getContext('2d')!.fillRect(0, 0, 300, 150);
    const png = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
    const result = await prepareImage(new File([png], 'wide.png', { type: 'image/png' }), 100);
    expect(result.type).toBe('image/jpeg');
    expect(result.name).toBe('wide.jpg');
    const bitmap = await createImageBitmap(result);
    expect([bitmap.width, bitmap.height]).toEqual([100, 50]);
  });

  it('refuses files that are not images', async () => {
    await expectAsync(prepareImage(new File(['hello'], 'note.txt', { type: 'text/plain' }))).toBeRejected();
  });
});
