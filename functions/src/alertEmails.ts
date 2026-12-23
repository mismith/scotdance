import type { Reference } from 'firebase-admin/database';
import { getPostmark } from './utility/email';
import { V4_SITE, appModel, sendOptions, sentFrom } from './utility/emailModel';
import { oneAddress } from './utility/recipients';

// "It's published", by email, for someone with a competition's alerts on and
// no phone to send a notification to: on the website, alerts have no other
// way to reach them (ADR 0024).

export interface AlertEmail {
  uid: string;
  /** As the notification would say: "Lochside Games is live". */
  title: string;
  body: string;
  /** A path in the app. */
  link: string;
}
export type SendAlertEmail = (alert: AlertEmail) => Promise<void>;

interface Auth {
  getUser(uid: string): Promise<{ email?: string; disabled?: boolean }>;
}

export function getOnAlertEmail(config: { db: Reference; name?: string; description?: string; email?: string }, auth: () => Auth): SendAlertEmail {
  return async ({ uid, title, body, link }) => {
    try {
      const user = await auth().getUser(uid);
      const to = user.disabled ? null : oneAddress(user.email);
      if (!to) return;
      const site = sentFrom(V4_SITE);
      await getPostmark().sendEmailWithTemplate({
        From: config.email,
        To: to,
        ...sendOptions('competition-published'),
        TemplateModel: { app: appModel(config, site), title, body, page: { link: `${site.url}${link}` } },
      });
    } catch (err: any) {
      // No such account or address any more: trying again won't help.
      if (err?.code === 'auth/user-not-found' || err?.code === 406 || err?.code === 300) return;
      throw err;
    }
  };
}
