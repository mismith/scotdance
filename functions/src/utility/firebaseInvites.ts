// Invites kept in the database, for a subclass to email and act on. Brought in from @mismith/firebase-tools (as in v3),
// whose fixed axios version had security holes; nothing here needed it.

/** Whether an invite's date has been set and has passed. */
const reached = (date?: string | null) => !!date && Date.now() >= new Date(date).getTime();

export class FirebaseInvites {
  constructor(protected database: any, protected config: any) {}

  // What a subclass can act on.
  /* eslint-disable @typescript-eslint/no-unused-vars */
  async handleCreate(_snap: any, _ctx: any): Promise<void> {}
  /** Sent again: by default the same as the first time. */
  async handleResend(snap: any, ctx: any): Promise<void> {
    return this.handleCreate(snap, ctx);
  }
  async handleAccept(_snap: any, _ctx: any): Promise<void> {}
  async handleCancel(_snap: any, _ctx: any): Promise<void> {}
  async handleDelete(_snap: any, _ctx: any): Promise<void> {}
  /* eslint-enable @typescript-eslint/no-unused-vars */
  async handleError(err: any, snap: any, ctx: any): Promise<void> {
    console.error(err, snap?.val(), ctx);
  }

  /** Database triggers for the invites under `path`. */
  hook(path: string) {
    const ref = this.database.ref(`${path}/{inviteId}`);

    /** Stamps who sent it, and clears what an earlier sending left. */
    const send = async (after: any, ctx: any) => {
      await after.ref.update({ createdBy: ctx.auth.uid, expires: null, cancelled: null, accepted: null });
      return after.ref.once('value');
    };

    return {
      onCreate: ref.onCreate(async (after: any, ctx: any) => {
        try {
          if (!after.child('created').val()) return;
          await this.handleCreate(await send(after, ctx), ctx);
        } catch (err) {
          await this.handleError(err, after, ctx);
        }
      }),
      onUpdate: ref.onUpdate(async ({ before, after }: any, ctx: any) => {
        const changed = (key: string) => before.child(key).val() !== after.child(key).val();
        const invite = after.val();
        try {
          if (changed('created')) {
            if (reached(invite.accepted)) throw new Error('invite already accepted');
            await this.handleResend(await send(after, ctx), ctx);
          } else if (changed('cancelled')) {
            if (reached(invite.accepted)) throw new Error('invite already accepted');
            await this.handleCancel(after, ctx);
          } else if (changed('accepted')) {
            if (reached(invite.expires)) throw new Error('invite has expired');
            if (reached(invite.cancelled)) throw new Error('invite was cancelled');
            await after.ref.update({ acceptedBy: ctx.auth.uid });
            await this.handleAccept(await after.ref.once('value'), ctx);
          }
        } catch (err) {
          await this.handleError(err, after, ctx);
        }
      }),
      onDelete: ref.onDelete(async (before: any, ctx: any) => {
        try {
          await this.handleDelete(before, ctx);
        } catch (err) {
          await this.handleError(err, before, ctx);
        }
      }),
    };
  }
}
