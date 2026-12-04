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
  const timeoutPromise = new Promise((resolve) =>
    setTimeout(() => {
      console.warn('OCR melebihi batas waktu 4.5 detik, dialihkan ke PENDING_REVIEW');
      resolve({
        isValid: false,
        details: { isAmountMatch: false, isAccountMatch: false, isHolderMatch: false }
      });
    }, 4500)
  );

  const ocrTask = (async () => {
    try {
      const Tesseract = require('tesseract.js');
// Di dalam Tesseract.recognize:
const res1 = await Tesseract.recognize(imageBuffer, 'eng', {
  langPath: path.join(__dirname, '..'),
  cachePath: '/tmp',
  gzip: false,
  logger: () => {}
});
      return checkReceiptText(res1.data.text, expectedAmount);
    } catch (err) {
      console.error('OCR Serverless Fallback:', err.message);
      return {
        isValid: false,
        details: { isAmountMatch: false, isAccountMatch: false, isHolderMatch: false }
      };
    }
  })();

  return Promise.race([ocrTask, timeoutPromise]);
}

module.exports = verifyReceiptOCR;