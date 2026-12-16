import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(__dirname, '../../..');
export const promoDir = resolve(__dirname, '..');
export const tmpPromo = join(repoRoot, 'tmp', 'promo');
export const assetsDir = join(tmpPromo, 'assets');
export const audioDir = join(tmpPromo, 'audio');
export const videoDir = join(tmpPromo, 'video');
export const articleDir = join(tmpPromo, 'article');
export const cardsDir = join(tmpPromo, 'cards');
