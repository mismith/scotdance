import { attachUserToOrganisation } from './organisations';
import { attachUserToCompetition } from './utility/competition';
import { getPostmark } from './utility/email';
import { V4_SITE, appModel, firstName, organisationMark, sendOptions, sentFrom, summary, type SentFrom } from './utility/emailModel';
import { isEmulator } from './utility/env';
import { inviteRecipient } from './utility/recipients';

// Invites to help run a competition or an organisation. The apps write them to
// the database (the rules decide who can send and accept), and these triggers
// email them and give or take away access. A trigger runs a moment after the
// write that set it off, so each acts on the invite as it is by then: one
// cancelled, deleted or accepted meanwhile stays that way.

interface Invite {
  created?: string;
  createdBy?: string;
  cancelled?: string;
  expires?: string;
  accepted?: string;
  acceptedBy?: string;
  /** The site it was sent from (utility/emailModel.ts). */
  origin?: string;
  payload?: { email?: string };
  /** When its email last didn't go out, for whoever sent it to send the link another way. */
  emailFailed?: string;
}

/** What people are invited to: the part that differs between competitions and organisations. */
interface InviteTo {
  /** The trigger's path parameter that names it. */
  idParam: string;
  email(db: any, id: string, invite: Invite): Promise<{ template: string; from: SentFrom; path: string; model: object }>;
  setAccess(db: any, id: string, userId: string, value: true | null): Promise<void>;
}

export const toCompetition: InviteTo = {
  idParam: 'competitionId',
  async email(db, id, { origin }) {
    // The link opens the app the invite was sent from.
    const from = sentFrom(origin);
    const competition = (await db.child(`competitions/${id}`).once('value')).val();
    return {
      template: from.v4 ? 'competition-invite' : 'competition-admin-invite',
      from,
      path: `${from.v4 ? '' : '/#'}/competitions/${id}`,
      model: { competition, summary: summary(competition ?? undefined) },
    };
  },
  setAccess: (db, competitionId, userId, value) => attachUserToCompetition({ db, competitionId, userId, value }),
};

export const toOrganisation: InviteTo = {
  idParam: 'organisationId',
  async email(db, id, { origin }) {
    // Organisations are v4's, so this is always the v4 email.
    const organisation = (await db.child(`organisations/${id}`).once('value')).val();
    return {
      template: 'organisation-invite',
      from: sentFrom(origin || V4_SITE),
      path: `/organisations/${id}`,
      model: { organisation: { ...organisation, mark: organisationMark(organisation ?? undefined) } },
    };
  },
  setAccess: (db, organisationId, userId, value) => attachUserToOrganisation({ db, organisationId, userId, value }),
};

/**
 * Changes an invite as it is now, in one step. `change` gives back the new one,
 * or undefined to leave it be. Null if it was left, or has been deleted
 * (answering null for a missing one also makes the server send the real value
 * when nothing is cached).
 */
async function edit(ref: any, change: (invite: Invite) => Invite | undefined): Promise<Invite | null> {
  const { committed, snapshot } = await ref.transaction((current: Invite | null) => (current ? change(current) : null));
  return committed ? snapshot.val() : null;
}

/** Database triggers for the invites under `path`. */
export function inviteTriggers(to: InviteTo, path: string, database: any, config: any) {
  const { db } = config;

  async function send(ref: any, sent: Invite, ctx: any) {
    const { uid } = ctx.auth;
    // Sending again opens a cancelled invite, but not one cancelled since.
    const invite = await edit(ref, (now) => (
      now.accepted || now.created !== sent.created || (now.cancelled && now.cancelled !== sent.cancelled)
        ? undefined
        : { ...now, createdBy: uid, cancelled: null, expires: null }
    ));
    if (!invite) return;
    try {
      const { template, from, path: page, model } = await to.email(db, ctx.params[to.idParam], invite);
      const inviter = await firstName(db, uid);
      const address = await inviteRecipient(config.inviteLimits, invite, uid);
      await getPostmark().sendEmailWithTemplate({
        From: config.email,
        To: isEmulator() ? config.email : address,
        ...sendOptions(template),
        TemplateModel: {
          app: appModel(config, from),
          ...model,
          inviter: inviter && { name: inviter },
          invite: { ...invite, link: `${from.url}${page}/invites/${ctx.params.inviteId}` },
        },
      });
      if (invite.emailFailed) await edit(ref, (now) => ({ ...now, emailFailed: null }));
    } catch (err) {
      // The invite stands without its email.
      console.error('invite email failed', err);
      await edit(ref, (now) => ({ ...now, emailFailed: new Date().toISOString() }));
    }
  }

  async function accept(ref: any, { accepted }: Invite, ctx: any) {
    const { uid } = ctx.auth;
    const invite = await edit(ref, (now) => (
      now.accepted !== accepted || now.cancelled || (now.expires && Date.now() >= new Date(now.expires).getTime())
        ? undefined
        : { ...now, acceptedBy: uid }
    ));
    if (!invite) return;
    await to.setAccess(db, ctx.params[to.idParam], uid, true);
    // Deleted while that was being saved: its own trigger may have taken the access away first.
    if (!(await ref.once('value')).exists()) await to.setAccess(db, ctx.params[to.idParam], uid, null);
  }

  /** A failure is logged, with the invite it was for. */
  const logged = async (invite: Invite, ctx: any, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (err) {
      console.error(err, invite, ctx);
    }
  };

  const ref = database.ref(`${path}/{inviteId}`);
  return {
    onCreate: ref.onCreate((snap: any, ctx: any) => {
      const invite: Invite = snap.val();
      return logged(invite, ctx, async () => {
        if (invite.created) await send(snap.ref, invite, ctx);
      });
    }),
    onUpdate: ref.onUpdate(({ before, after }: any, ctx: any) => {
      const was: Invite = before.val();
      const invite: Invite = after.val();
      return logged(invite, ctx, async () => {
        if (invite.created && invite.created !== was.created) await send(after.ref, invite, ctx);
        else if (invite.accepted && invite.accepted !== was.accepted) await accept(after.ref, invite, ctx);
      });
    }),
    // Removing an admin deletes their invite, which takes their access away.
    onDelete: ref.onDelete((snap: any, ctx: any) => {
      const invite: Invite = snap.val();
      return logged(invite, ctx, async () => {
        if (invite.acceptedBy) await to.setAccess(db, ctx.params[to.idParam], invite.acceptedBy, null);
      });
    }),
  };
}
