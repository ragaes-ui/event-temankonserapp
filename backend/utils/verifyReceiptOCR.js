const Tesseract = require('tesseract.js');
const JimpModule = require('jimp');
const Jimp = JimpModule.Jimp || JimpModule;

async function cropSingleAmountLine(imageBuffer, Jimp) {
  try {
    const img = await Jimp.read(imageBuffer);
    const w = img.bitmap.width;
    const h = img.bitmap.height;

    const cropY = Math.floor(h * 0.33);
    const cropH = Math.floor(h * 0.12);

    try {
      img.crop({ x: Math.floor(w * 0.15), y: cropY, w: Math.floor(w * 0.70), h: cropH });
      img.resize({ h: 75 });
    } catch (e) {
      img.crop(Math.floor(w * 0.15), cropY, Math.floor(w * 0.70), cropH);
      img.resize(Jimp.AUTO, 75);
    }

    img.greyscale().contrast(0.6);

    if (typeof img.getBuffer === 'function') {
      return await img.getBuffer('image/png');
    }
    return await img.getBufferAsync(Jimp.MIME_PNG);
  } catch (err) {
    console.error('Crop Jimp gagal:', err.message);
    return imageBuffer;
  }
}

function checkReceiptText(rawText, expectedAmount) {
  const upperText = rawText.toUpperCase();

  const normalizedText = upperText
    .replace(/[OQ]/g, '0')
    .replace(/(?<=[0-9.,])[IL|]|[IL|](?=[0-9.,])/g, '1');

  const digitsOnly = normalizedText.replace(/[^0-9]/g, '');

  const targetAccNum = (process.env.BANK_ACCOUNT_NUMBER || '').replace(/[^0-9]/g, '');
  const targetHolder = (process.env.BANK_ACCOUNT_HOLDER || '').toUpperCase().trim();
  const targetAmountStr = String(expectedAmount);

  const isAmountMatch = digitsOnly.includes(targetAmountStr);

  const last6Digits = targetAccNum.slice(-6);
  const isAccountMatch =
    (targetAccNum && digitsOnly.includes(targetAccNum)) ||
    (last6Digits.length >= 6 && digitsOnly.includes(last6Digits));

  const holderWords = targetHolder.split(/\s+/).filter(w => w.length >= 3);
  const matchedWords = holderWords.filter(word => upperText.includes(word));
  const isHolderMatch = holderWords.length > 0 && matchedWords.length >= Math.min(2, holderWords.length);

  return {
    isValid: isAmountMatch && isAccountMatch && isHolderMatch,
    details: { isAmountMatch, isAccountMatch, isHolderMatch }
  };
}

async function verifyReceiptOCR(imageBuffer, expectedAmount) {
  try {
    // Lazy-load modul berat agar tidak memicu crash saat cold start di Vercel
    const Tesseract = require('tesseract.js');
    const JimpModule = require('jimp');
    const Jimp = JimpModule.Jimp || JimpModule;

    // Pass 1: Scan seluruh gambar
    const res1 = await Tesseract.recognize(imageBuffer, 'eng', { cachePath: '/tmp' });
    let combinedText = res1.data.text;
    let result = checkReceiptText(combinedText, expectedAmount);

    // Pass 2: Baca 1 pita horizontal nominal dengan PSM 7 + cachePath /tmp
    if (!result.details.isAmountMatch) {
      const lineBuffer = await cropSingleAmountLine(imageBuffer, Jimp);
      const res2 = await Tesseract.recognize(lineBuffer, 'eng', {
        cachePath: '/tmp',
        tessedit_pageseg_mode: '7',
      });
      console.log('Baris Nominal Terbaca:', JSON.stringify(res2.data.text.trim()));
      combinedText += `\n${res2.data.text}`;
      result = checkReceiptText(combinedText, expectedAmount);
    }

    console.log('--- HASIL BACAAN OCR ---');
    console.log('Status:', result.details);

    return result;
  } catch (err) {
    // Jika OCR error/timeout di serverless, alihkan ke ACC manual EO tanpa menjatuhkan server
    console.error('OCR Serverless Fallback:', err.message);
    return {
      isValid: false,
      details: { isAmountMatch: false, isAccountMatch: false, isHolderMatch: false }
    };
  }
}

module.exports = verifyReceiptOCR;