const nodemailer = require('nodemailer');

async function sendTicketEmail(order, tickets) {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_APP_PASSWORD) {
    console.warn('[Email] EMAIL_USER / EMAIL_APP_PASSWORD belum diatur, email dilewati.');
    return;
  }

  if (!order.email) return;

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_APP_PASSWORD
    }
  });

  // Siapkan lampiran inline (cid) & blok HTML untuk setiap tiket
  const attachments = [];
  const ticketsHtml = tickets.map((t, idx) => {
    const cidName = `qr-${t.ticketCode}@ticket`;
    const base64Data = t.qrCodeBase64.replace(/^data:image\/png;base64,/, '');

    attachments.push({
      filename: `${t.ticketCode}.png`,
      content: Buffer.from(base64Data, 'base64'),
      cid: cidName
    });

    return `
      <div style="border: 1px solid #e2e8f0; border-radius: 16px; overflow: hidden; margin-bottom: 20px; background: #ffffff;">
        <div style="background: #4f46e5; color: #ffffff; padding: 12px 20px; font-weight: bold; font-size: 14px;">
          TIKET #${idx + 1} • ${t.tierName.toUpperCase()}
        </div>
        <div style="padding: 20px; text-align: center;">
          <div style="font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: bold;">Pemegang Tiket</div>
          <div style="font-size: 18px; font-weight: 800; color: #0f172a; margin-top: 2px;">${t.holderName}</div>
          <div style="font-size: 12px; color: #475569; margin-top: 2px;">Komunitas: ${t.community || 'Umum / Individu'}</div>

          <div style="margin: 18px 0;">
            <img src="cid:${cidName}" alt="QR Code Tiket" style="width: 190px; height: 190px; border: 2px dashed #cbd5e1; border-radius: 12px; padding: 8px;" />
          </div>

          <div style="background: #f1f5f9; padding: 8px 14px; border-radius: 8px; font-family: monospace; font-size: 14px; font-weight: bold; color: #0f172a; letter-spacing: 1px;">
            ${t.ticketCode}
          </div>
        </div>
      </div>
    `;
  }).join('');

  const frontendUrl = process.env.FRONTEND_URL || 'https://eventtemankonser.vercel.app';
  const ticketPageUrl = `${frontendUrl}/ticket.html?order_id=${order.orderId}`;

  const htmlContent = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; background: #f8fafc; padding: 24px; border-radius: 16px;">
      <div style="text-align: center; margin-bottom: 20px;">
        <h2 style="color: #0f172a; margin: 0;">🎉 E-Ticket Kamu Siap Digunakan!</h2>
        <p style="color: #475569; font-size: 13px; margin-top: 6px;">
          Pembayaran untuk <strong>${order.eventTitle}</strong> (${order.orderId}) telah dikonfirmasi. Tunjukkan QR Code di bawah ini di pintu masuk venue.
        </p>
      </div>

      ${ticketsHtml}

      <div style="text-align: center; margin-top: 24px;">
        <a href="${ticketPageUrl}" style="display: inline-block; background: #0f172a; color: #ffffff; text-decoration: none; font-weight: bold; font-size: 13px; padding: 12px 24px; border-radius: 10px;">
          Buka E-Ticket di Browser
        </a>
        <p style="font-size: 11px; color: #94a3b8; margin-top: 14px;">
          QR Code berlaku untuk 1x scan masuk gate. Jangan bagikan kode tiket ini kepada orang lain.
        </p>
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: `"E-Ticket ${order.eventTitle}" <${process.env.EMAIL_USER}>`,
    to: order.email,
    subject: `🎟️ E-Ticket Kamu: ${order.eventTitle} (${order.orderId})`,
    html: htmlContent,
    attachments
  });
}

module.exports = sendTicketEmail;