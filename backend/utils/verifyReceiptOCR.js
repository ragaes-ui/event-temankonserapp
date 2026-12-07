const path = require('path');
const Tesseract = require('tesseract.js');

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