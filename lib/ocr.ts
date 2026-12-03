// Lê o texto de uma foto de comprovante no próprio aparelho (Tesseract, grátis, sem enviar a foto a ninguém).
// Os arquivos do OCR (~5 MB) são servidos pelo próprio app em /ocr e baixados só na primeira leitura.
import { parseReceipt, type ReceiptGuess } from "@/lib/receiptParse";

export type { ReceiptGuess };

/** Lê a foto e devolve o que conseguiu achar (campos null quando não achou). */
export async function readReceipt(image: Blob, today: string, onProgress?: (pct: number) => void): Promise<ReceiptGuess> {
  const { createWorker, OEM } = await import("tesseract.js");
  const base = `${window.location.origin}/ocr`;
  const worker = await createWorker("por", OEM.LSTM_ONLY, {
    workerPath: `${base}/worker.min.js`,
    corePath: base,
    langPath: base,
    gzip: true,
    workerBlobURL: false,
    logger: m => { if (m.status === "recognizing text" && onProgress) onProgress(Math.round(m.progress * 100)); },
  });
  try {
    const { data } = await worker.recognize(image);
    return parseReceipt(data.text, today);
  } finally {
    await worker.terminate();
  }
}
