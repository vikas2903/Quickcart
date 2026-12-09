import nodemailer from "nodemailer";

const SUPPORT_EMAIL = "support@digisidekick.com";

export async function sendSupportEmail({ shop, name, email, description }) {
  const { BREVO_SMTP_USER, BREVO_SMTP_PASS, MAIL_FROM } = process.env;
  if (!BREVO_SMTP_USER || !BREVO_SMTP_PASS || !MAIL_FROM) {
    throw new Error("Support email is not configured on the server");
  }

  const port = Number(process.env.BREVO_SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Support email SMTP port is invalid");
  }

  const replyTo = String(email || "").trim();
  if (replyTo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo)) {
    throw new Error("Enter a valid reply email address");
  }

  const transporter = nodemailer.createTransport({
    host: process.env.BREVO_SMTP_HOST || "smtp-relay.brevo.com",
    port,
    secure: port === 465,
    auth: {
      user: BREVO_SMTP_USER,
      pass: BREVO_SMTP_PASS,
    },
  });

  const safeName = String(name || "").trim();
  const safeShop = String(shop || "").trim();
  const safeDescription = String(description || "").trim();
  const subjectName = (safeName || safeShop || "Unknown").replace(/[\r\n]+/g, " ");
  const info = await transporter.sendMail({
    from: MAIL_FROM,
    to: SUPPORT_EMAIL,
    replyTo: replyTo || undefined,
    subject: `Support Request from ${subjectName}`,
    text: [
      `Name: ${safeName || "-"}`,
      `Email: ${replyTo || "-"}`,
      `Store: ${safeShop || "-"}`,
      "",
      "Description:",
      safeDescription || "-",
    ].join("\n"),
  });

  return { messageId: info.messageId };
}