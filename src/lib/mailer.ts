import nodemailer from 'nodemailer';

const isDev = process.env.NODE_ENV !== 'production';

function createMailTransport() {
  if (process.env.SMTP_HOST) {
    return nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: false,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  // Dev: use JSON transport so emails are logged to console instead of sent
  return nodemailer.createTransport({ jsonTransport: true });
}

const transporter = createMailTransport();

export async function sendOtpEmail(to: string, code: string): Promise<void> {
  const info = await transporter.sendMail({
    from: process.env.SMTP_FROM ?? '"CPI Work Allocation" <noreply@cpi.com.ph>',
    to,
    subject: 'Your CPI login code',
    text: `Your one-time login code is: ${code}\n\nIt expires in 10 minutes. Do not share it.`,
    html: `<p>Your one-time login code is: <strong style="font-size:1.5em;letter-spacing:0.15em">${code}</strong></p><p>It expires in <strong>10 minutes</strong>. Do not share it.</p>`,
  });

  if (isDev) {
    console.log('[mailer] OTP email (simulated):', JSON.stringify(info));
  }
}
