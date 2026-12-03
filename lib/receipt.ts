// Prepara a foto do comprovante: reduz para no máximo 1600px e salva em JPEG (fica leve para enviar).

export class ReceiptImageError extends Error {}

const MAX_SIDE = 1600;
const QUALITY = 0.8;

async function decode(file: Blob): Promise<CanvasImageSource & { width: number; height: number }> {
  if (typeof createImageBitmap === "function") {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { /* tenta pelo <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function compressImage(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new ReceiptImageError("Escolha uma imagem (foto ou print do comprovante).");
  let img;
  try { img = await decode(file); } catch { throw new ReceiptImageError("Não foi possível abrir essa imagem. Tente uma foto em JPG ou PNG."); }
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ReceiptImageError("Não foi possível preparar a imagem.");
  ctx.fillStyle = "#fff"; // PNG com fundo transparente fica branco
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, "image/jpeg", QUALITY));
  if (!blob) throw new ReceiptImageError("Não foi possível preparar a imagem.");
  return blob;
}
