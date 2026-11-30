import { MongoServerError, ObjectId } from "mongodb";

import { getAdmin, hashPassword, type UserDoc } from "@/lib/server/auth";
import { getDb } from "@/lib/server/mongodb";
import { jsonError, jsonOk, readJsonBody } from "@/lib/server/security";
import { noteError, withMetrics } from "@/lib/server/metrics";
import { toAdminAccount } from "@/lib/server/users";
import { cleanUserInput, userInputErrors } from "@/lib/users";

export const dynamic = "force-dynamic";

/** Every account, most recently signed-in first. Admins only. */
async function handleGET(_request: Request) {
  try {
    const admin = await getAdmin();
    if (!admin) return jsonError(403, "Only admins can see users.");

    const users = await (await getDb())
      .collection<UserDoc>("users")
      .find({}, { projection: { name: 1, email: 1, phone: 1, role: 1, createdAt: 1, lastLoginAt: 1 } })
      .sort({ lastLoginAt: -1, createdAt: -1 })
      .limit(1000)
      .toArray();

    return jsonOk({ accounts: users.map((user) => toAdminAccount(user, admin)) });
  } catch (error) {
    noteError(error);
    console.error("Could not list users:", error instanceof Error ? error.message : error);
    return jsonError(500, "Could not load users.");
  }
}

/**
 * Adds an account: body { name, email, phone, role, password }. Admins only.
 * The new person signs in with that email and password; nobody is signed in by this.
 */
async function handlePOST(request: Request) {
  try {
    const admin = await getAdmin();
    if (!admin) return jsonError(403, "Only admins can add users.");

    const parsed = await readJsonBody(request);
    if ("response" in parsed) return parsed.response;
    const input = cleanUserInput(parsed.body);
    const errors = userInputErrors(input, true);
    const field = Object.keys(errors)[0] as keyof typeof errors | undefined;
    if (field) return jsonError(400, errors[field] ?? "Invalid request.", { field });

    const user: UserDoc = {
      _id: new ObjectId(),
      name: input.name,
      email: input.email,
      ...(input.phone ? { phone: input.phone } : {}),
      passwordHash: await hashPassword(input.password),
      role: input.role,
      createdAt: new Date(),
    };
    try {
      await (await getDb()).collection<UserDoc>("users").insertOne(user);
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) {
        return jsonError(409, "An account with this email already exists.", { field: "email" });
      }
      throw error;
    }

    console.info(`User added: ${admin.email} created account ${user._id.toHexString()} (${user.role}).`);
    return jsonOk({ account: toAdminAccount(user, admin) }, 201);
  } catch (error) {
    noteError(error);
    console.error("Could not add user:", error instanceof Error ? error.message : error);
    return jsonError(500, "The user could not be added. Please try again.");
  }
}

export const GET = withMetrics("auth", handleGET);
export const POST = withMetrics("auth", handlePOST);
