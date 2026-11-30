import { MongoServerError, ObjectId } from "mongodb";

import { getAdmin, hashPassword, type UserDoc } from "@/lib/server/auth";
import { getDb } from "@/lib/server/mongodb";
import { jsonError, jsonOk, readJsonBody } from "@/lib/server/security";
import { disconnectUser } from "@/lib/server/realtime";
import { deleteUserAndData, endSessions, toAdminAccount } from "@/lib/server/users";
import { noteError, withMetrics } from "@/lib/server/metrics";
import { cleanUserInput, userInputErrors } from "@/lib/users";

export const dynamic = "force-dynamic";

/**
 * Manages one account. Only POST reaches the API (see middleware.ts), so the
 * body says what to do. Admins only.
 *
 *   { action: "make-admin" } / { action: "remove-admin" }   change the role
 *   { action: "update", name, email, phone, role, password } edit details; an empty
 *                                                           password keeps the old one
 *   { action: "delete" }                                    delete the account and its chat
 *
 * An admin can't change their own role or delete themselves, so the store
 * always keeps at least one admin. Role changes apply on that person's next
 * page load: roles are read from the database on every request.
 */
async function handlePOST(request: Request, { params }: { params: { id: string } }) {
  try {
    const admin = await getAdmin();
    if (!admin) return jsonError(403, "Only admins can manage users.");

    if (!/^[a-f0-9]{24}$/i.test(params.id)) return jsonError(404, "Account not found.");
    const id = new ObjectId(params.id);
    const isSelf = id.equals(admin._id);

    const parsed = await readJsonBody(request);
    if ("response" in parsed) return parsed.response;
    const { action } = parsed.body;
    const users = (await getDb()).collection<UserDoc>("users");

    // ------------------------------------------------------------- role
    if (action === "make-admin" || action === "remove-admin") {
      if (isSelf) return jsonError(400, "You can't change your own role.");
      const role: UserDoc["role"] = action === "make-admin" ? "admin" : "customer";
      const result = await users.findOneAndUpdate({ _id: id }, { $set: { role } }, { returnDocument: "after" });
      if (!result) return jsonError(404, "Account not found.");
      // Live-message sockets carry the role they connected with: close them so the
      // next connection gets the new access (a removed admin stops receiving the inbox).
      disconnectUser(params.id);
      console.info(`Role change: ${admin.email} set account ${params.id} to ${role}.`);
      return jsonOk({ account: toAdminAccount(result, admin) });
    }

    // ------------------------------------------------------------- update
    if (action === "update") {
      const input = cleanUserInput(parsed.body);
      const errors = userInputErrors(input, false);
      const field = Object.keys(errors)[0] as keyof typeof errors | undefined;
      if (field) return jsonError(400, errors[field] ?? "Invalid request.", { field });

      const existing = await users.findOne({ _id: id });
      if (!existing) return jsonError(404, "Account not found.");
      if (isSelf && input.role !== existing.role) {
        return jsonError(400, "You can't change your own role.", { field: "role" });
      }

      const set: Partial<UserDoc> = { name: input.name, email: input.email, role: input.role };
      if (input.phone) set.phone = input.phone;
      if (input.password) set.passwordHash = await hashPassword(input.password);
      try {
        // An empty phone field removes the number.
        await users.updateOne({ _id: id }, input.phone ? { $set: set } : { $set: set, $unset: { phone: "" } });
      } catch (error) {
        if (error instanceof MongoServerError && error.code === 11000) {
          return jsonError(409, "Another account already uses this email.", { field: "email" });
        }
        throw error;
      }

      // A new password signs the person out everywhere (not the admin's own current session).
      if (input.password && !isSelf) await endSessions(id);
      else if (input.role !== existing.role) disconnectUser(params.id);

      const updated = await users.findOne({ _id: id });
      console.info(`User updated: ${admin.email} edited account ${params.id}${input.password ? " (new password)" : ""}.`);
      return jsonOk({ account: toAdminAccount(updated ?? { ...existing, ...set }, admin) });
    }

    // ------------------------------------------------------------- delete
    if (action === "delete") {
      if (isSelf) return jsonError(400, "You can't delete your own account.");
      if (!(await deleteUserAndData(id))) return jsonError(404, "Account not found.");
      console.info(`User deleted: ${admin.email} deleted account ${params.id}.`);
      return jsonOk({ id: params.id, deleted: true });
    }

    return jsonError(400, "Invalid request.");
  } catch (error) {
    noteError(error);
    console.error("Could not update user:", error instanceof Error ? error.message : error);
    return jsonError(500, "The change could not be saved. Please try again.");
  }
}

export const POST = withMetrics("auth", handlePOST);
