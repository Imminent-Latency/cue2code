import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { chatMayUseFolder, type ChatState, type SavedChat } from "./chat-state";
import { needsSending, type SavedComment, type SentMark } from "./saved-comments";
import type { SavedMark } from "./saved-marks";

/** Comments are kept until deleted; their pictures only this long after being sent. */
export const SENT_PICTURE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** `folder` separates projects that use the same address. It is empty until one is set. */
export type CommentSite = { origin: string; folder: string };

export type SavedSiteSummary = CommentSite & {
  comments: number;
  pictureBytes: number;
  chats: number;
  /** Regions and drawings. */
  marks: number;
};

type CommentRecord = CommentSite &
  Omit<SavedComment, "picture"> & { id: string; pictureId?: string };

type MarkRecord = CommentSite & SavedMark & { id: string; page: string };

export type VersionPicture = { commit: string; chatId: string; dataUrl: string };

type PictureRecord = {
  /** A comment's id, or a region's. */
  commentId: string;
  shotId: string;
  dataUrl: string;
  sentAt?: number;
};

interface StateSchema extends DBSchema {
  comments: {
    key: string;
    value: CommentRecord;
    indexes: { site: [string, string] };
  };
  pictures: {
    key: string;
    value: PictureRecord;
    indexes: { sentAt: number };
  };
  /** Apart from their conversations, so listing chats stays cheap. */
  chats: {
    key: string;
    value: SavedChat;
    indexes: { site: [string, string] };
  };
  conversations: {
    key: string;
    value: { chatId: string; state: ChatState };
  };
  marks: {
    key: string;
    value: MarkRecord;
    indexes: { site: [string, string] };
  };
  versionPictures: {
    key: string;
    value: VersionPicture;
    indexes: { chat: string };
  };
}

export type SaveCommentInput = {
  site: CommentSite;
  comment: Omit<SavedComment, "picture" | "sent">;
  /** `null` removes the picture; leaving it out keeps the stored one. */
  picture?: SavedComment["picture"] | null;
};

/** Owned by the background worker, so pages and content scripts never open it. */
export class StateStore {
  private db: Promise<IDBPDatabase<StateSchema>> | null = null;

  constructor(private readonly name = "pt_ext_state") {}

  private open(): Promise<IDBPDatabase<StateSchema>> {
    this.db ??= openDB<StateSchema>(this.name, 3, {
      async upgrade(db, oldVersion, _newVersion, tx) {
        if (oldVersion < 1) {
          db.createObjectStore("comments", { keyPath: "id" }).createIndex("site", [
            "origin",
            "folder",
          ]);
          db.createObjectStore("pictures", { keyPath: "commentId" }).createIndex(
            "sentAt",
            "sentAt",
          );
        }
        if (oldVersion < 2) {
          db.createObjectStore("chats", { keyPath: "id" }).createIndex("site", [
            "origin",
            "folder",
          ]);
          db.createObjectStore("conversations", { keyPath: "chatId" });
        }
        db.createObjectStore("marks", { keyPath: "id" }).createIndex("site", [
          "origin",
          "folder",
        ]);
        db.createObjectStore("versionPictures", { keyPath: "commit" }).createIndex(
          "chat",
          "chatId",
        );
        if (oldVersion !== 2) return;
        // Chats saved before versions had names made each version from the one before.
        for (const chat of await tx.objectStore("chats").getAll()) {
          if (!chat.copy) continue;
          const { base, versions } = chat.copy;
          const newest = versions.at(-1)?.commit ?? base;
          await tx.objectStore("chats").put({
            ...chat,
            copy: {
              ...chat.copy,
              at: newest,
              agentAt: newest,
              versions: versions.map((version, index) => ({
                ...version,
                parent: versions[index - 1]?.commit ?? null,
                label: index === 0 ? "A" : `A${index + 1}`,
              })),
            },
          });
        }
      },
      terminated: () => {
        this.db = null;
      },
    }).catch((err: unknown) => {
      this.db = null;
      throw err;
    });
    return this.db;
  }

  /** Comments of one page, oldest first, and how many unsent ones the site's other pages have. */
  async listPage(
    { origin, folder }: CommentSite,
    page: string,
  ): Promise<{ comments: SavedComment[]; otherPages: number }> {
    const db = await this.open();
    const records = await db.getAllFromIndex("comments", "site", [origin, folder]);
    return {
      comments: await this.withPictures(records.filter((r) => r.page === page)),
      otherPages: records.filter(
        (r) => r.page !== page && needsSending(r.annotation, r.sent, r.pictureId),
      ).length,
    };
  }

  async listUnsentElsewhere(
    { origin, folder }: CommentSite,
    page: string,
  ): Promise<SavedComment[]> {
    const db = await this.open();
    const records = await db.getAllFromIndex("comments", "site", [origin, folder]);
    return this.withPictures(
      records.filter(
        (r) => r.page !== page && needsSending(r.annotation, r.sent, r.pictureId),
      ),
    );
  }

  private async withPictures(records: CommentRecord[]): Promise<SavedComment[]> {
    const db = await this.open();
    return Promise.all(
      records
        .sort((a, b) => a.annotation.createdAt - b.annotation.createdAt)
        .map(async ({ annotation, anchor, page, sent, pictureId }) => {
          const picture = pictureId ? await db.get("pictures", annotation.id) : undefined;
          return {
            annotation,
            page,
            ...(anchor ? { anchor } : {}),
            ...(sent ? { sent } : {}),
            ...(picture
              ? { picture: { shotId: picture.shotId, dataUrl: picture.dataUrl } }
              : {}),
          };
        }),
    );
  }

  async save({ site, comment, picture }: SaveCommentInput): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(["comments", "pictures"], "readwrite");
    const comments = tx.objectStore("comments");
    const pictures = tx.objectStore("pictures");
    const id = comment.annotation.id;
    const existing = await comments.get(id);
    if (existing && existing.origin !== site.origin) {
      tx.abort();
      await tx.done.catch(() => {});
      throw new Error("That comment belongs to another site.");
    }
    // Another tab may already have saved a later edit.
    const isStale =
      existing && existing.annotation.updatedAt > comment.annotation.updatedAt;
    const record: CommentRecord = {
      ...(existing ?? { ...site, id, page: comment.page }),
      annotation: isStale ? existing.annotation : comment.annotation,
      ...(comment.anchor ? { anchor: comment.anchor } : {}),
    };
    if (picture) {
      record.pictureId = picture.shotId;
      await pictures.put({ commentId: id, ...picture });
    } else if (picture === null) {
      delete record.pictureId;
      await pictures.delete(id);
    } else if (needsSending(record.annotation, record.sent, record.pictureId)) {
      // The picture will be sent again, so it no longer expires.
      const stored = await pictures.get(id);
      if (stored?.sentAt !== undefined) {
        delete stored.sentAt;
        await pictures.put(stored);
      }
    }
    await comments.put(record);
    await tx.done;
  }

  /** Sets or, with `null`, clears the sent mark. Ids from other sites are ignored. */
  async markSent(
    origin: string,
    marks: readonly { id: string; mark: SentMark | null }[],
  ): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(["comments", "marks", "pictures"], "readwrite");
    const comments = tx.objectStore("comments");
    const pageMarks = tx.objectStore("marks");
    const pictures = tx.objectStore("pictures");
    for (const { id, mark } of marks) {
      const comment = await comments.get(id);
      const pageMark = comment ? undefined : await pageMarks.get(id);
      const existing = comment ?? pageMark;
      if (existing?.origin !== origin) continue;
      // Agents can answer out of order. The latest message is what counts.
      if (mark && existing.sent && existing.sent.at > mark.at) continue;
      const change = mark ? { sent: mark } : {};
      if (comment) {
        const { sent: _sent, ...record } = comment;
        await comments.put({ ...record, ...change });
      } else if (pageMark) {
        const { sent: _sent, ...record } = pageMark;
        await pageMarks.put({ ...record, ...change } as MarkRecord);
      }
      const stored = await pictures.get(id);
      if (!stored) continue;
      const { sentAt: _sentAt, ...picture } = stored;
      // A picture taken since then was not part of the message, so it does not expire.
      const wasSent = mark?.shotId === picture.shotId;
      await pictures.put({ ...picture, ...(mark && wasSent ? { sentAt: mark.at } : {}) });
    }
    await tx.done;
  }

  /** A page's regions and drawings, oldest first. */
  async listMarks({ origin, folder }: CommentSite, page: string): Promise<SavedMark[]> {
    const db = await this.open();
    const records = await db.getAllFromIndex("marks", "site", [origin, folder]);
    return Promise.all(
      records
        .filter((record) => record.page === page)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(async ({ id, kind, data, anchor, createdAt, sent }) => {
          const picture = kind === "region" ? await db.get("pictures", id) : undefined;
          return {
            id,
            kind,
            data,
            anchor,
            createdAt,
            ...(sent ? { sent } : {}),
            ...(picture
              ? { picture: { shotId: picture.shotId, dataUrl: picture.dataUrl } }
              : {}),
          } as SavedMark;
        }),
    );
  }

  /** `picture` left out keeps the stored one, and `null` removes it. */
  async saveMark(
    site: CommentSite,
    page: string,
    { picture: _picture, sent: _sent, ...mark }: SavedMark,
    picture?: SavedMark["picture"] | null,
  ): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(["marks", "pictures"], "readwrite");
    const existing = await tx.objectStore("marks").get(mark.id);
    if (existing && existing.origin !== site.origin) {
      tx.abort();
      await tx.done.catch(() => {});
      throw new Error("That mark belongs to another site.");
    }
    await tx.objectStore("marks").put({
      ...site,
      page,
      ...mark,
      ...(existing?.sent ? { sent: existing.sent } : {}),
    } as MarkRecord);
    if (picture) await tx.objectStore("pictures").put({ commentId: mark.id, ...picture });
    else if (picture === null) await tx.objectStore("pictures").delete(mark.id);
    await tx.done;
  }

  async deleteMarks(origin: string, ids: readonly string[]): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(["marks", "pictures"], "readwrite");
    for (const id of ids) {
      const record = await tx.objectStore("marks").get(id);
      if (record?.origin !== origin) continue;
      await tx.objectStore("marks").delete(id);
      await tx.objectStore("pictures").delete(id);
    }
    await tx.done;
  }

  async listVersionPictures(chatId: string): Promise<VersionPicture[]> {
    const db = await this.open();
    return db.getAllFromIndex("versionPictures", "chat", chatId);
  }

  async saveVersionPicture(picture: VersionPicture): Promise<void> {
    const db = await this.open();
    await db.put("versionPictures", picture);
  }

  async deleteVersionPictures(commits: Iterable<string>): Promise<void> {
    const db = await this.open();
    const tx = db.transaction("versionPictures", "readwrite");
    for (const commit of commits) await tx.store.delete(commit);
    await tx.done;
  }

  /** One site's chats, or all of them when no site is given. */
  async listChats(site?: CommentSite): Promise<SavedChat[]> {
    const db = await this.open();
    return site
      ? db.getAllFromIndex("chats", "site", [site.origin, site.folder])
      : db.getAll("chats");
  }

  async getChat(id: string): Promise<{ chat: SavedChat; state: ChatState } | undefined> {
    const db = await this.open();
    const tx = db.transaction(["chats", "conversations"]);
    const [chat, conversation] = await Promise.all([
      tx.objectStore("chats").get(id),
      tx.objectStore("conversations").get(id),
    ]);
    return chat && conversation ? { chat, state: conversation.state } : undefined;
  }

  async saveChat(chat: SavedChat, state: ChatState): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(["chats", "conversations"], "readwrite");
    await Promise.all([
      tx.objectStore("chats").put(chat),
      tx.objectStore("conversations").put({ chatId: chat.id, state }),
      tx.done,
    ]);
  }

  async deleteChat(id: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(["chats", "conversations", "versionPictures"], "readwrite");
    const pictures = tx.objectStore("versionPictures");
    for (const commit of await pictures.index("chat").getAllKeys(id)) {
      await pictures.delete(commit);
    }
    await tx.objectStore("chats").delete(id);
    await tx.objectStore("conversations").delete(id);
    await tx.done;
  }

  async delete(origin: string, ids: readonly string[]): Promise<void> {
    await this.deleteWhere(ids, (record) => record.origin === origin);
  }

  /** Deletes everything of one site, or of all sites when none is given. */
  async clear(site?: CommentSite): Promise<void> {
    const db = await this.open();
    if (site) {
      for (const chat of await this.listChats(site)) await this.deleteChat(chat.id);
      const marks = await db.getAllKeysFromIndex("marks", "site", [site.origin, site.folder]);
      await this.deleteMarks(site.origin, marks);
      const ids = await db.getAllKeysFromIndex("comments", "site", [
        site.origin,
        site.folder,
      ]);
      await this.deleteWhere(ids, () => true);
      return;
    }
    const tx = db.transaction(
      ["comments", "pictures", "chats", "conversations", "marks", "versionPictures"],
      "readwrite",
    );
    await Promise.all([
      tx.objectStore("comments").clear(),
      tx.objectStore("pictures").clear(),
      tx.objectStore("chats").clear(),
      tx.objectStore("conversations").clear(),
      tx.objectStore("marks").clear(),
      tx.objectStore("versionPictures").clear(),
      tx.done,
    ]);
  }

  private async deleteWhere(
    ids: readonly string[],
    allowed: (record: CommentRecord) => boolean,
  ): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(["comments", "pictures"], "readwrite");
    for (const id of ids) {
      const record = await tx.objectStore("comments").get(id);
      if (!record || !allowed(record)) continue;
      await tx.objectStore("comments").delete(id);
      await tx.objectStore("pictures").delete(id);
    }
    await tx.done;
  }

  /** What was saved before a folder was set belongs to the first folder chosen. */
  async adoptFolder(origin: string, folder: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(["comments", "chats", "marks"], "readwrite");
    const marks = tx.objectStore("marks");
    for (const mark of await marks.index("site").getAll([origin, ""])) {
      await marks.put({ ...mark, folder });
    }
    const comments = tx.objectStore("comments");
    for (const record of await comments.index("site").getAll([origin, ""])) {
      await comments.put({ ...record, folder });
    }
    const chats = tx.objectStore("chats");
    for (const chat of await chats.index("site").getAll([origin, ""])) {
      if (chatMayUseFolder(chat, folder)) await chats.put({ ...chat, folder });
    }
    await tx.done;
  }

  async pruneSentPictures(now: number): Promise<void> {
    const db = await this.open();
    const expired = await db.getAllKeysFromIndex(
      "pictures",
      "sentAt",
      IDBKeyRange.upperBound(now - SENT_PICTURE_TTL_MS),
    );
    if (expired.length === 0) return;
    const tx = db.transaction(["comments", "pictures"], "readwrite");
    for (const id of expired) {
      await tx.objectStore("pictures").delete(id);
      const record = await tx.objectStore("comments").get(id);
      if (!record) continue;
      delete record.pictureId;
      await tx.objectStore("comments").put(record);
    }
    await tx.done;
  }

  async summarize(): Promise<SavedSiteSummary[]> {
    const db = await this.open();
    const sites = new Map<string, SavedSiteSummary>();
    const siteById = new Map<string, SavedSiteSummary>();
    const siteOf = ({ origin, folder }: CommentSite) => {
      const key = JSON.stringify([origin, folder]);
      const site = sites.get(key) ?? {
        origin,
        folder,
        comments: 0,
        pictureBytes: 0,
        chats: 0,
        marks: 0,
      };
      sites.set(key, site);
      return site;
    };
    for (const comment of await db.getAll("comments")) {
      const site = siteOf(comment);
      site.comments += 1;
      siteById.set(comment.id, site);
    }
    for (const mark of await db.getAll("marks")) {
      const site = siteOf(mark);
      site.marks += 1;
      siteById.set(mark.id, site);
    }
    for (const chat of await db.getAll("chats")) siteOf(chat).chats += 1;
    const tx = db.transaction("pictures");
    for await (const cursor of tx.store) {
      const site = siteById.get(cursor.value.commentId);
      if (site) site.pictureBytes += cursor.value.dataUrl.length;
    }
    return [...sites.values()].sort(
      (a, b) => a.origin.localeCompare(b.origin) || a.folder.localeCompare(b.folder),
    );
  }
}
