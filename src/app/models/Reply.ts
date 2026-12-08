/** What she sends from the write-back page. Any one of the three parts is enough. */
export interface Reply {
  id?: string;
  visitorId?: string;
  sessionId?: string;
  reaction?: string | null;
  /** What the reaction means, filled in by the server from the options config. */
  reactionLabel?: string | null;
  seasonUserId?: string | null;
  /** Filled in by the server from the chosen profile. */
  seasonName?: string | null;
  message?: string | null;
  /** Sent from a browser signed in to admin: a test, no notification was sent. */
  fromAdminDevice?: boolean;
  createdAt?: string;
}
