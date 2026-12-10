// Outgoing email, pluggable. By default it only logs (dev): the message, with its link, goes to the server log.
// TODO(seller): in production call setMailer() at startup with a function that sends through your provider
// (Resend, Postmark, SES, SMTP...), reading its key from an environment variable. No provider is wired in here.
export interface Mail { to: string; subject: string; text: string }
export type Mailer = (m: Mail) => Promise<void>;

let send: Mailer = async (m) => console.error(`[mail] to=${m.to} subject="${m.subject}"\n${m.text}`);
export const setMailer = (fn: Mailer) => { send = fn; };
export const sendMail = (m: Mail) => send(m);
