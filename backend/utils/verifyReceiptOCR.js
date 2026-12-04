const Tesseract = require('tesseract.js');
const JimpModule = require('jimp');
const Jimp = JimpModule.Jimp || JimpModule;

async function cropSingleAmountLine(imageBuffer) {
  try {
    const img = await Jimp.read(imageBuffer);
    const w = img.bitmap.width;
    const h = img.bitmap.height;

    // Potong pita horizontal tepat di posisi angka nominal (33% sampai 45% tinggi gambar)
    const cropY = Math.floor(h * 0.33);
    const cropH = Math.floor(h * 0.12);

    try {
      img.crop({ x: Math.floor(w * 0.15), y: cropY, w: Math.floor(w * 0.70), h: cropH }); // Jimp v1
      img.resize({ h: 75 }); // Standarkan tinggi huruf ke 75px agar tidak terlalu tebal
    } catch (e) {
      img.crop(Math.floor(w * 0.15), cropY, Math.floor(w * 0.70), cropH); // Jimp v0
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

  // Normalisasi karakter yang sering tertukar dengan angka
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
  // Pass 1: Scan seluruh gambar (menangkap nama penerima, rekening, & struk bank biasa)
  const res1 = await Tesseract.recognize(imageBuffer, 'eng', { cachePath: '/tmp' });
  let combinedText = res1.data.text;
  let result = checkReceiptText(combinedText, expectedAmount);

  // Pass 2: Jika nominal besar belum terbaca, baca 1 pita horizontal nominal dengan PSM 7 (Single Line)
  if (!result.details.isAmountMatch) {
    const lineBuffer = await cropSingleAmountLine(imageBuffer);
    const res2 = await Tesseract.recognize(lineBuffer, 'eng', {
      tessedit_pageseg_mode: '7', // Paksa baca sebagai 1 baris teks tunggal
    });
    console.log('Baris Nominal Terbaca:', JSON.stringify(res2.data.text.trim()));
    combinedText += `\n${res2.data.text}`;
    result = checkReceiptText(combinedText, expectedAmount);
  }

  console.log('--- HASIL BACAAN OCR ---');
  console.log('Status:', result.details);

  return result;
}

module.exports = verifyReceiptOCR;