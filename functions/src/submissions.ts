import { placeOf } from './place';
import { getPostmark } from './utility/email';
import { attachUserToCompetition } from './utility/competition';
import { organisationsForSubmission } from './organisations';
import { pairFor, writeLink } from './links';
import { isEmulator } from './utility/env';
import { reviewReasons, type ReviewContext } from './review';
import { entriesReturnUrl } from '../../shared/entriesReturn';
import { oneAddress } from './utility/recipients';
import { adminSite, appModel, firstName, sendOptions, sentFrom, summary, type SentFrom } from './utility/emailModel';

export { summary };

// A failed email mustn't fail the trigger: the submission (or the
// competition made from it) stands, and Murray sees it in System admin.
async function sendEmail(message) {
  if (!message.To) {
    console.warn(`${message.TemplateAlias} not emailed: not one email address`);
    return;
  }
  try {
    await getPostmark().sendEmailWithTemplate(message);
  } catch (err) {
     
    console.error(`${message.TemplateAlias} email failed`, err);
  }
}

// Each submission emails the address it gives, so a flood of them would be a
// spam relay. Past a few a day from one account, or a few dozen an hour from
// everyone, they're kept for review but send nothing.
const HOUR = 60 * 60 * 1000;
const PER_ACCOUNT_PER_DAY = 10;
const PER_HOUR = 30;

// A reply as the template lays it out: paragraphs (split at blank lines) of
// lines, so it reads as typed (Postmark escapes each one), the same as plain
// text, and its start for the inbox preview. (The app's preview of the email,
// web/src/lib/admin/submissions.ts, splits it the same way.)
export function replyModel(reply: string) {
  const paragraphs = reply.trim().split(/\n\s*\n/)
    .map((p) => ({ lines: p.split('\n').map((line) => line.trim()).filter(Boolean) }))
    .filter((p) => p.lines.length);
  // (By character, not UTF-16 unit, so an emoji isn't cut in half.)
  const first = [...(paragraphs[0]?.lines.join(' ') ?? '')];
  return {
    paragraphs,
    text: paragraphs.map((p) => p.lines.join('\n')).join('\n\n'),
    preview: first.length > 120 ? `${first.slice(0, 119).join('')}…` : first.join(''),
  };
}

class Submissions {
  database;
  config;

  constructor(database, config = {}) {
    this.database = database;
    this.config = config;
  }

  // For the site it was sent from (utility/emailModel.ts), with what was
  // submitted in a line or two.
  getTemplateModel(submission, from: SentFrom) {
    return {
      app: appModel(this.config, from),
      ...submission,
      summary: summary(submission.competition),
    };
  }

  async isFlood(submission) {
    const submissions = this.config.db.child('competitions:submissions');
    const [mine, recent] = await Promise.all([
      submissions.orderByChild('submittedBy').equalTo(submission.submittedBy).get(),
      submissions.orderByChild('receivedAt').startAt(Date.now() - HOUR).get(),
    ]);
    const mineToday = Object.values(mine.val() || {})
      .filter((s: any) => s.receivedAt >= Date.now() - 24 * HOUR).length;
    return mineToday > PER_ACCOUNT_PER_DAY || recent.numChildren() > PER_HOUR;
  }

  // What a new submission is checked against (review.ts): what's already here
  // and already submitted for its date, and any organisation it asks to be
  // listed under that the submitter doesn't run.
  async reviewContext(submissionId, submission): Promise<ReviewContext> {
    const { db } = this.config;
    const today = new Date().toISOString().slice(0, 10);
    const date = submission.competition?.date;
    const unclaimed = Promise.all(Object.keys(submission.organisations ?? {}).map(async (oid) => {
      const theirs = (await db.child(`organisations:permissions/${oid}/users/${submission.submittedBy}`).get()).val() === true;
      return theirs ? null : (await db.child(`organisations/${oid}/name`).get()).val() || 'an organisation that’s been deleted';
    }));
    if (typeof date !== 'string' || !date) return { today, competitions: [], submissions: [], unclaimed: (await unclaimed).filter(Boolean) };
    const [competitions, submissions] = await Promise.all([
      db.child('competitions').orderByChild('date').equalTo(date).get(),
      db.child('competitions:submissions').orderByChild('competition/date').equalTo(date).get(),
    ]);
    return {
      today,
      competitions: Object.values(competitions.val() || {}).map((c: any) => c?.name).filter(Boolean),
      submissions: Object.entries(submissions.val() || {})
        .filter(([id, other]: [string, any]) => id !== submissionId && !other?.rejected && (other?.receivedAt ?? 0) <= (submission.receivedAt ?? Infinity))
        .map(([, other]: [string, any]) => other?.competition?.name)
        .filter(Boolean),
      unclaimed: (await unclaimed).filter(Boolean),
    };
  }

  /** The map pin for a submitted competition that came without one, or null */
  async pinFor(competition) {
    const c = competition || {};
    if (Number.isFinite(c.lat) && Number.isFinite(c.lng)) return null;
    const iso = typeof c.country === 'string' && /^[A-Z]{2}$/.test(c.country) ? c.country : null;
    const read = async (path: string) => (await this.config.db.child(path).get()).val();
    try {
      const placed = await placeOf(read, this.config.findPlace?.(), {
        venue: c.venue,
        address: c.address,
        town: c.location,
        country: iso ? { iso, name: new Intl.DisplayNames('en', { type: 'region' }).of(iso) } : undefined,
      });
      return placed?.pin ?? null;
    } catch (err) {
      console.warn('submission pin not found', err instanceof Error ? err.message : err);
      return null;
    }
  }

  async handleCreate(snap, ctx) {

    const { submissionId } = ctx.params;
    const submission = snap.val();

    if (await this.isFlood(submission)) {
      console.warn(`Submission ${submissionId} from ${submission.submittedBy}: too many lately, so no emails`);
      return;
    }

    // Checked as it arrives. With nothing for a person to look at, it's
    // approved now: the update trigger creates the competition, emails them
    // that it's approved, and emails you that it was. Otherwise it waits,
    // saying why, and both are told as before. (Unless it's been decided or
    // deleted meanwhile.)
    const review = reviewReasons(submission, await this.reviewContext(submissionId, submission));
    // A venue typed into the form, not picked from its search, has no map pin: it is looked up here (place.ts),
    // and saved with the check so the competition is made with it. What was typed stays as typed.
    const pin = await this.pinFor(submission.competition);
    const { committed, snapshot } = await snap.ref.transaction((current) => {
      if (!current) return null;
      if (current.approved || current.rejected) return undefined;
      const placed = pin && current.competition && !Number.isFinite(current.competition.lat)
        ? { ...current, competition: { ...current.competition, ...pin } }
        : current;
      return review.length ? { ...placed, review } : { ...placed, approved: new Date().toISOString(), autoApproved: true };
    });
    if (!committed || !snapshot.exists() || !review.length) return;
    // Nothing to go on (no name, date or town: the rules refuse these now, but
    // an old app or a direct write got one through): it waits in Needs a
    // look, saying why, without emailing anyone about a blank.
    const c = submission.competition || {};
    if (![c.name, c.date, c.location].some((v) => typeof v === 'string' && v.trim())) {
      console.warn(`Submission ${submissionId} from ${submission.submittedBy}: no name, date or town, so no emails`);
      return;
    }
    // (Nested, so the email leaves the list out when there isn't one.)
    const reviewed = { ...submission, review: { reasons: review } };
    const from = sentFrom(submission.origin);
    const admin = adminSite(from);

    // send emails
    await sendEmail({
      From: this.config.email,
      To: isEmulator() ? this.config.email : oneAddress(submission.contact?.email),
      ...sendOptions(from.v4 ? 'submission-received' : 'competition-submission'),
      TemplateModel: this.getTemplateModel(reviewed, from),
    });
    await sendEmail({
      From: this.config.email,
      ReplyTo: oneAddress(submission.contact?.email) ?? undefined,
      To: this.config.email,
      ...sendOptions('admin-submission-review'),
      TemplateModel: {
        ...this.getTemplateModel(reviewed, admin),
        admin: {
          link: `${admin.url}/admin/submissions/${submissionId}`,
        },
      },
    });
  }

  // Tidied while it waits (a name's capitals, a mistyped date): it's checked
  // again, so what it says needs a look is what's left. Approving it is still
  // yours to do.
  async handleEdited(snap) {
    const latest = (await snap.ref.get()).val();
    if (!latest || latest.approved || latest.rejected) return;
    const reasons = reviewReasons(latest, await this.reviewContext(snap.key, latest));
    const review = reasons.length ? reasons : null;
    await snap.ref.transaction((current) => {
      if (!current) return null;
      if (current.approved || current.rejected || JSON.stringify(current.review ?? null) === JSON.stringify(review)) return undefined;
      return { ...current, review };
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async handleApproved(snap, ctx) {
    const submission = snap.val();
    const submissionId = snap.key;
    const from = sentFrom(submission.origin);
    const { competition = {}, contact = {}, submittedBy } = submission;

    // create competition, linking back to submission (and vice versa).
    // Its organisations are the submission's own (below), checked on arrival,
    // and Entries sets up its registration: neither comes in with its details.
    const competitionSnap = await this.config.db.child('competitions').push({
      ...competition,
      organisations: null,
      entriesRegistration: null,
      entriesRegistrationReleasedBinding: null,
      submissionId,
    });
    const competitionId = competitionSnap.key;
    await snap.ref.update({
      competitionId,
    });
    // give submitter admin privileges to competition
    await attachUserToCompetition({
      db: this.config.db,
      userId: submittedBy,
      competitionId,
    });
    // list it under the organisations it asked for (making the new ones, with
    // the submitter as their admin)
    const organisationIds = await organisationsForSubmission(this.config.db, submission);
    if (organisationIds.length) {
      await this.config.db.update(Object.fromEntries(
        organisationIds.map((id) => [`competitions/${competitionId}/organisations/${id}`, true]),
      ));
      await snap.ref.update({ organisationIds: Object.fromEntries(organisationIds.map((id) => [id, true])) });
    }
    await this.linkWeekend(submissionId, submission, competitionId);
    // Only now can Entries refresh their pass and find the competition and its organisations.
    if (submission.returnTo === 'entries') await snap.ref.update({ entriesReady: true });

    // send email
    await sendEmail({
      From: this.config.email,
      To: isEmulator() ? this.config.email : oneAddress(contact.email),
      ...sendOptions(from.v4 ? 'submission-approved' : 'competition-submission-approved'),
      TemplateModel: {
        ...this.getTemplateModel(submission, from),
        admin: {
          link: submission.returnTo === 'entries'
            ? entriesReturnUrl(competitionId, isEmulator() ? process.env.ENTRIES_ORIGIN : undefined)
            : from.v4 ? `${from.url}/competitions/${competitionId}/manage` : `${from.url}/#/competitions/${competitionId}/admin`,
        },
      },
    });

    // Approved as it arrived: you hear what went through, with a link to
    // manage it (to fix anything there).
    if (submission.autoApproved) {
      const admin = adminSite(from);
      await sendEmail({
        From: this.config.email,
        ReplyTo: oneAddress(contact.email) ?? undefined,
        To: this.config.email,
        ...sendOptions('admin-submission-auto-approved'),
        TemplateModel: {
          ...this.getTemplateModel(submission, admin),
          admin: {
            link: `${admin.url}/competitions/${competitionId}/manage`,
          },
        },
      });
    }
  }

  // Another competition that weekend (ADR 0009): a submission can say it's
  // linked with the one sent just before it (`linkedTo`, that one's id).
  // Whichever of the two is approved second links their competitions, the
  // first as the main one, sharing only what wouldn't replace anything the
  // second has of its own. Never failing the approval: when they can't be
  // linked (both linked with others already, say), they're left unlinked,
  // and the second says why (`notLinked`).
  async linkWeekend(submissionId: string, submission, competitionId: string) {
    const { db } = this.config;
    const pairs = [];
    try {
      // Approved second, after the one before it.
      if (typeof submission.linkedTo === 'string' && /^[^.#$/[\]]{1,128}$/.test(submission.linkedTo)) {
        const first = (await db.child(`competitions:submissions/${submission.linkedTo}`).get()).val();
        if (first?.competitionId) pairs.push({ secondId: submissionId, second: submission, secondCompetition: competitionId, first, firstCompetition: first.competitionId });
      }
      // Approved second, after one sent after it.
      const later = (await db.child('competitions:submissions').orderByChild('linkedTo').equalTo(submissionId).get()).val() ?? {};
      for (const [id, s] of Object.entries(later) as [string, any][]) {
        if (s?.competitionId) pairs.push({ secondId: id, second: s, secondCompetition: s.competitionId, first: submission, firstCompetition: competitionId });
      }
    } catch (err) {
      console.error(`Submission ${submissionId}: couldn’t look for its linked one`, err);
      return;
    }
    for (const pair of pairs) await this.link(pair);
  }

  async link({ secondId, second, secondCompetition, first, firstCompetition }) {
    const { db } = this.config;
    // Only one person's own two: anyone could name a popular competition's submission.
    if (!second.submittedBy || second.submittedBy !== first.submittedBy) return;
    const mark = db.child(`competitions:submissions/${secondId}`);
    // Once, though both approvals can get here at the same moment.
    const { committed } = await mark.child('linked').transaction((current) => (current ? undefined : new Date().toISOString()));
    if (!committed) return;
    try {
      await writeLink(db, await pairFor(db, secondCompetition, firstCompetition), 'unreplaced');
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(`Submission ${secondId}: not linked`, reason);
      await mark.update({ linked: null, notLinked: reason });
    }
  }

  // Rejected with a reply: it's emailed to them, inside a short note signed by
  // whoever rejected it. Without one (or as spam, where a reply would confirm
  // the address works) no one is told. The submission says how it went:
  // `replied`, or `replyFailed` so it can be sent again (`rejection/retried`)
  // or another way.
  async handleRejected(snap, ctx) {
    const submission = snap.val();
    const { reason, reply } = submission.rejection || {};
    if (typeof reply !== 'string' || !reply.trim() || reason === 'spam') return;
    // Approved, deleted, rejected again or sent again since (a quick change
    // of mind, or Send again tapped twice)? Then this one's moot.
    const latest = (await snap.ref.get()).val();
    if (!latest || latest.approved || latest.rejected !== submission.rejected
      || latest.rejection?.retried !== submission.rejection?.retried) return;

    const signer = await firstName(this.config.db, ctx.auth?.uid || submission.rejectedBy);
    const from = sentFrom(submission.origin);

    // (Unless it's been deleted meanwhile: update() would bring it back as a shell.)
    const mark = async (fields) => {
      if ((await snap.ref.get()).exists()) await snap.ref.update(fields);
    };
    try {
      const to = oneAddress(submission.contact?.email);
      if (!to) throw new Error('not one email address');
      await getPostmark().sendEmailWithTemplate({
        From: this.config.email,
        To: isEmulator() ? this.config.email : to,
        ...sendOptions(from.v4 ? 'submission-rejected' : 'competition-submission-rejected'),
        TemplateModel: {
          ...this.getTemplateModel(submission, from),
          competition: { ...submission.competition, name: submission.competition?.name?.trim() || 'your competition' },
          contact: { ...submission.contact, name: submission.contact?.name?.trim() || null },
          reply: replyModel(reply),
          signer,
        },
      });
      await mark({ replied: new Date().toISOString(), replyFailed: null });
    } catch (err) {
      console.error('competition-submission-rejected email failed', err);
      await mark({ replyFailed: new Date().toISOString() });
    }
  }

  async handleError(err, snap, ctx) {
     
    console.error(err, snap && snap.val(), ctx);
  }

  hook(path) {
    const ref = this.database.ref(`${path}/{submissionId}`);

    return {
      ref,
      onCreate: ref.onCreate(async (after, ctx) => {
        try {
          // A transaction, so a submission deleted meanwhile (an admin tidying
          // up) isn't brought back as a `{ submittedBy }` shell. (Its first try
          // sees null when nothing is cached; answering null makes the server
          // send the real value for a second try, and leaves a deleted one be.)
          // receivedAt is the server's clock, for the flood check. (Its
          // registration number is as sent: the app showed it tidied.)
          const { committed, snapshot } = await after.ref.transaction((current) => (
            current ? { ...current, submittedBy: ctx.auth ? ctx.auth.uid : 'admin', receivedAt: Date.now() } : null
          ));
          if (!committed || !snapshot.exists()) return null;

          return await this.handleCreate(snapshot, ctx);
        } catch (err) {
          return this.handleError(err, after, ctx);
        }
      }),
      onUpdate: ref.onUpdate(async ({ before, after }, ctx) => {
        try {
          // approved (by you, or as it arrived): only as it becomes approved,
          // so a later change to `approved` doesn't make the competition twice
          if (after.child('approved').val() && !before.child('approved').val()) {
            await after.ref.update({
              approvedBy: after.child('autoApproved').val() ? 'auto' : ctx.auth ? ctx.auth.uid : 'admin',
            });
            const snap = await after.ref.once('value');

            return await this.handleApproved(snap, ctx);
          }
          // rejected, or its reply sent again
          const rejected = after.child('rejected').val();
          const retried = after.child('rejection/retried').val();
          if (rejected && (rejected !== before.child('rejected').val() || retried !== before.child('rejection/retried').val())) {
            return await this.handleRejected(after, ctx);
          }
          // tidied while it waits
          if (!after.child('approved').val() && !rejected
            && JSON.stringify(before.child('competition').val()) !== JSON.stringify(after.child('competition').val())) {
            return await this.handleEdited(after);
          }
          return null;
        } catch (err) {
          return this.handleError(err, after, ctx);
        }
      }),
    };
  }
}

export default Submissions;
