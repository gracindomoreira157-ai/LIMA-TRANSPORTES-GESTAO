export const MAX_COMPANY_LOGO_DATA_URL_LENGTH = 200_000;
export const TARGET_COMPANY_LOGO_DATA_URL_LENGTH = 180_000;
export const MAX_COMPANY_LOGO_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB raw upload cap

export const ALLOWED_COMPANY_LOGO_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

const VALID_DATA_URL_REGEX = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;

export function isValidCompanyLogoDataUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value === '') return true;
  if (value.length > MAX_COMPANY_LOGO_DATA_URL_LENGTH) return false;
  return VALID_DATA_URL_REGEX.test(value);
}

export function hasCompanyLogo(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && isValidCompanyLogoDataUrl(value);
}

export function getCompanyLogoFormat(dataUrl: string): 'PNG' | 'JPEG' | null {
  if (!hasCompanyLogo(dataUrl)) return null;
  if (dataUrl.startsWith('data:image/png;base64,')) return 'PNG';
  if (dataUrl.startsWith('data:image/jpeg;base64,')) return 'JPEG';
  return null;
}

function decodeBase64Prefix(base64: string, maxBytes: number): Uint8Array | null {
  try {
    const charsNeeded = Math.min(base64.length, Math.ceil(maxBytes / 3) * 4);
    const slice = base64.slice(0, charsNeeded);
    if (typeof globalThis.atob === 'function') {
      const binary = globalThis.atob(slice);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        out[i] = binary.charCodeAt(i);
      }
      return out;
    }
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(slice, 'base64'));
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Pure TypeScript PNG/JPEG dimension parser (works identically in browser and Node.js).
 */
export function extractImageDimensionsFromDataUrl(
  dataUrl: string
): { width: number; height: number } | null {
  const format = getCompanyLogoFormat(dataUrl);
  if (!format) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const base64 = dataUrl.slice(commaIdx + 1);

  if (format === 'PNG') {
    const bytes = decodeBase64Prefix(base64, 32);
    if (!bytes || bytes.length < 24) return null;
    // PNG signature: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes[0] !== 0x89 ||
      bytes[1] !== 0x50 ||
      bytes[2] !== 0x4e ||
      bytes[3] !== 0x47
    ) {
      return null;
    }
    const width =
      ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const height =
      ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    if (width > 0 && height > 0) return { width, height };
    return null;
  }

  // JPEG: scan SOF0..SOF3 markers in first 64 KB
  const bytes = decodeBase64Prefix(base64, 65536);
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    // SOF0 (0xC0), SOF1 (0xC1), SOF2 (0xC2), SOF3 (0xC3)
    if (marker >= 0xc0 && marker <= 0xc3) {
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (segmentLength < 2) break;
    offset += 2 + segmentLength;
  }
  return null;
}

export function computeFittedLogoRect(
  dims: { width: number; height: number } | null,
  maxWidth: number,
  maxHeight: number
): { width: number; height: number } {
  if (!dims || dims.width <= 0 || dims.height <= 0) {
    const side = Math.min(maxWidth, maxHeight);
    return { width: side, height: side };
  }
  const scale = Math.min(maxWidth / dims.width, maxHeight / dims.height);
  return {
    width: Math.max(4, Math.round(dims.width * scale * 100) / 100),
    height: Math.max(4, Math.round(dims.height * scale * 100) / 100),
  };
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Não foi possível ler a imagem selecionada. Tente outro arquivo PNG ou JPG.'));
    };
    img.src = objectUrl;
  });
}

function renderCanvasDataUrl(
  img: HTMLImageElement,
  maxW: number,
  maxH: number,
  mime: 'image/png' | 'image/jpeg',
  quality?: number
): string {
  const naturalW = img.naturalWidth || img.width || 1;
  const naturalH = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxW / naturalW, maxH / naturalH);
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Seu navegador não suportou o processamento da imagem.');
  }

  if (mime === 'image/jpeg') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.clearRect(0, 0, width, height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);

  return mime === 'image/jpeg'
    ? canvas.toDataURL('image/jpeg', quality ?? 0.88)
    : canvas.toDataURL('image/png');
}

/**
 * Validates, sanitizes (re-encodes via Canvas stripping metadata/scripts),
 * and optimizes an uploaded company logo into a compact PNG or JPEG data URL
 * compatible with both Firestore and jsPDF.
 */
export async function processCompanyLogoFile(file: File): Promise<string> {
  if (!file) {
    throw new Error('Selecione um arquivo de imagem para a logo.');
  }

  const mime = (file.type || '').toLowerCase();
  if (!ALLOWED_COMPANY_LOGO_MIME_TYPES.includes(mime as (typeof ALLOWED_COMPANY_LOGO_MIME_TYPES)[number])) {
    throw new Error('Formato não suportado. Envie uma imagem PNG, JPG ou WebP.');
  }

  if (file.size > MAX_COMPANY_LOGO_UPLOAD_BYTES) {
    throw new Error('A imagem excede o limite de 5 MB. Escolha um arquivo menor.');
  }

  const img = await loadImageFromFile(file);

  // Prefer PNG first (preserves transparent backgrounds for company logos)
  const pngAttempts: [number, number][] = [
    [360, 180],
    [280, 140],
  ];
  for (const [w, h] of pngAttempts) {
    const candidate = renderCanvasDataUrl(img, w, h, 'image/png');
    if (
      candidate.length <= TARGET_COMPANY_LOGO_DATA_URL_LENGTH &&
      isValidCompanyLogoDataUrl(candidate)
    ) {
      return candidate;
    }
  }

  // Fallback to white-backed JPEG with progressive compression
  const jpegAttempts: [number, number, number][] = [
    [360, 180, 0.88],
    [320, 160, 0.82],
    [260, 130, 0.72],
    [200, 100, 0.65],
  ];
  for (const [w, h, q] of jpegAttempts) {
    const candidate = renderCanvasDataUrl(img, w, h, 'image/jpeg', q);
    if (
      candidate.length <= TARGET_COMPANY_LOGO_DATA_URL_LENGTH &&
      isValidCompanyLogoDataUrl(candidate)
    ) {
      return candidate;
    }
  }

  throw new Error('A imagem ficou muito grande mesmo após otimização. Tente uma logo mais simples.');
}
