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
  return `<div style="font-family:Dubai,Segoe UI,Tahoma,sans-serif;max-width:560px;margin:auto;color:#1A171C;background:#F0EDE6;padding:16px">
  <div style="background:#fff;padding:16px 22px;border:1px solid #E8E8E8;border-bottom:3px solid #9C771F;border-radius:8px 8px 0 0;text-align:right"><img src="https://legal.dubai.gov.ae/assets/govlogo/ladlogo.svg" alt="The Government of Dubai Legal Affairs Department" height="58" style="height:58px"></div>
  <div style="background:#fff;border:1px solid #E8E8E8;border-top:0;padding:24px;border-radius:0 0 8px 8px"><h2 style="color:#1A171C;margin-top:0">${esc(title)}</h2>
  ${paras.map(p => `<p>${esc(p)}</p>`).join('')}
  ${cta ? `<p style="margin:26px 0"><a href="${esc(cta.url)}" style="background:#9C771F;color:#fff;padding:13px 24px;border-radius:8px;text-decoration:none;font-weight:500">${esc(cta.label)}</a></p><p style="font-size:12px;color:#575757">If the button does not work, copy this link: ${esc(cta.url)}</p>` : ''}
  </div><p style="font-size:11px;color:#575757;text-align:center">© 2026 The Government of Dubai Legal Affairs Department · 800 523 · legal.dubai.gov.ae</p></div>`;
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
