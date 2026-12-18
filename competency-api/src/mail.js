'use strict';
/* Email: Azure Communication Services if configured, else SMTP, else log-only.
 * Every attempt is written to email_log so HR can see what went out. */
const { q } = require('./db');
let transport = null, mode = 'log';

function init() {
  if (process.env.ACS_CONNECTION_STRING && process.env.MAIL_FROM) {
    const { EmailClient } = require('@azure/communication-email');
    const client = new EmailClient(process.env.ACS_CONNECTION_STRING);
    transport = async m => {
      const poller = await client.beginSend({ senderAddress: process.env.MAIL_FROM, recipients: { to: [{ address: m.to }] },
        content: { subject: m.subject, plainText: m.text, html: m.html } });
      const r = await poller.pollUntilDone();
      if (r.status !== 'Succeeded') throw new Error('ACS status ' + r.status);
    };
    mode = 'acs';
  } else if (process.env.SMTP_HOST) {
    const nodemailer = require('nodemailer');
    const t = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: +(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined });
    transport = m => t.sendMail({ from: `"${process.env.MAIL_FROM_NAME || 'Competency Assessment'}" <${process.env.MAIL_FROM}>`, ...m });
    mode = 'smtp';
  }
  return mode;
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function wrap(title, paras, cta) {
  return `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;color:#1d2233">
  <div style="background:#202A50;color:#fff;padding:18px 22px;border-radius:10px 10px 0 0"><b>Legal Affairs Department</b><br><span style="color:#DCC894">Competency Assessment &amp; Development</span></div>
  <div style="border:1px solid #e3e5ec;border-top:0;padding:22px;border-radius:0 0 10px 10px"><h2 style="color:#202A50;margin-top:0">${esc(title)}</h2>
  ${paras.map(p => `<p>${esc(p)}</p>`).join('')}
  ${cta ? `<p style="margin:26px 0"><a href="${esc(cta.url)}" style="background:#202A50;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">${esc(cta.label)}</a></p><p style="font-size:12px;color:#6b7084">If the button does not work, copy this link: ${esc(cta.url)}</p>` : ''}
  </div></div>`;
}

async function send({ to, subject, title, paras, cta, kind }) {
  const text = [title, '', ...paras, '', cta ? `${cta.label}: ${cta.url}` : ''].join('\n');
  if (!to) return { ok: false, error: 'no address' };
  try {
    if (!transport) throw new Error('email not configured');
    await transport({ to, subject, text, html: wrap(title, paras, cta) });
    await q('INSERT INTO email_log(to_addr,subject,kind,status) VALUES ($1,$2,$3,$4)', [to, subject, kind, 'sent']);
    return { ok: true };
  } catch (e) {
    await q('INSERT INTO email_log(to_addr,subject,kind,status,error) VALUES ($1,$2,$3,$4,$5)', [to, subject, kind, 'failed', e.message]).catch(() => {});
    return { ok: false, error: e.message };
  }
}

module.exports = { init, send, mode: () => mode };
