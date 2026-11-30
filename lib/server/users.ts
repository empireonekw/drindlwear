import "server-only";

import { GridFSBucket, ObjectId } from "mongodb";

import type { AdminAccount } from "@/lib/users";

import type { UserDoc } from "./auth";
import { MESSAGE_IMAGE_BUCKET } from "./messages";
import { getDb } from "./mongodb";
import { disconnectUser, emitTo, ADMIN_ROOM } from "./realtime";
import { SOCKET_EVENTS } from "@/lib/messages";

/** An account as the admin Users page sees it (no password hash or IP data). */
export function toAdminAccount(user: UserDoc, viewer: UserDoc): AdminAccount {
  return {
    id: user._id.toHexString(),
    name: user.name,
    email: user.email,
    ...(user.phone ? { phone: user.phone } : {}),
    role: user.role,
    createdAt: user.createdAt.toISOString(),
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    isYou: user._id.equals(viewer._id),
  };
}

/** Signs an account out everywhere: removes its sessions and closes its live-message sockets. */
export async function endSessions(userId: ObjectId) {
  await (await getDb()).collection("sessions").deleteMany({ userId });
  disconnectUser(userId.toHexString());
}

/**
 * Deletes an account and everything stored for it: sessions, its chat with the
 * shop (conversation, messages and photos). Returns false when there was no such account.
 */
export async function deleteUserAndData(userId: ObjectId) {
  const db = await getDb();
  const deleted = await db.collection<UserDoc>("users").deleteOne({ _id: userId });
  if (!deleted.deletedCount) return false;

  await endSessions(userId);

  const conversation = await db.collection("conversations").findOne({ userId }, { projection: { _id: 1 } });
  if (conversation) {
    await db.collection("messages").deleteMany({ conversationId: conversation._id });
    await db.collection("conversations").deleteOne({ _id: conversation._id });
    // Tell open admin inboxes to refresh; the conversation is gone.
    emitTo(ADMIN_ROOM, SOCKET_EVENTS.conversation, { deleted: conversation._id.toHexString() });
  }

  const bucket = new GridFSBucket(db, { bucketName: MESSAGE_IMAGE_BUCKET });
  const photos = await bucket.find({ "metadata.customerId": userId }, { projection: { _id: 1 } }).toArray();
  await Promise.all(photos.map((photo) => bucket.delete(photo._id).catch(() => {})));
  return true;
}
