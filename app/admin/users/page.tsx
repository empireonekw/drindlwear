"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Activity, Eye, EyeOff, KeyRound, MessageSquare, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, Users } from "lucide-react";

import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Drawer,
  EmptyState,
  Field,
  inputClass,
  orderStatusTone,
  PageHeader,
  SearchInput,
  StatCard,
  tableClass,
  Tabs,
  tdClass,
  thClass,
  useToast,
} from "@/components/admin/ui";
import { Order, useStore } from "@/components/store";
import { money } from "@/lib/data";
import { formatOrderId } from "@/lib/order";
import {
  cleanUserInput,
  userInputErrors,
  type AdminAccount,
  type UserErrors,
  type UserField,
  type UserInput,
  type UserRole,
} from "@/lib/users";

/**
 * Users: every account in the store (MongoDB), most recently signed-in first,
 * plus guests who ordered without an account. Admins can add, edit and delete
 * accounts and make people admins. Orders are still kept in this browser, so
 * order counts only cover orders placed here.
 */

type Row = {
  key: string;
  /** Missing for guests who ordered without an account. */
  account?: AdminAccount;
  name: string;
  email: string;
  phone: string;
  orders: Order[];
  spent: number;
};

type RoleFilter = "all" | "customer" | "admin";
type RoleChange = { account: AdminAccount; action: "make-admin" | "remove-admin" };
/** The Add / Edit form: `account` is set when editing. */
type Editing = { account?: AdminAccount };

/** The list refreshes on its own this often, and whenever the tab is shown again. */
const REFRESH_MS = 30_000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const initials = (name: string) =>
  name
    .split(" ")
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/** "Just now", "12 min ago", "3 h ago", "Yesterday, 14:05", or a date. */
function whenAgo(iso: string | null) {
  if (!iso) return "Never";
  const at = new Date(iso);
  const minutes = Math.floor((Date.now() - at.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  if (minutes < 48 * 60) return `Yesterday, ${timeFormat.format(at)}`;
  return dateFormat.format(at);
}

/** A strong random password (letters and digits, no look-alikes) for new accounts. */
function generatePassword() {
  const letters = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const all = letters + digits;
  const pick = (set: string) => set[crypto.getRandomValues(new Uint32Array(1))[0] % set.length];
  const chars = [pick(letters), pick(digits), ...Array.from({ length: 12 }, () => pick(all))];
  // Shuffle so the guaranteed letter and digit aren't always first.
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

class RequestError extends Error {
  constructor(message: string, readonly field?: UserField) {
    super(message);
  }
}

/** Calls a users API route and returns its JSON, or throws the server's message (with the field it's about). */
async function usersRequest<T>(url: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new RequestError("Could not reach the server. Check your connection and try again.");
  }
  const data = (await response.json().catch(() => ({}))) as T & { error?: string; field?: UserField };
  if (response.status === 403) throw new RequestError("Your admin session has ended. Sign in again.");
  if (!response.ok) throw new RequestError(data.error ?? "The change could not be saved.", data.field);
  return data;
}

const emptyForm: UserInput = { name: "", email: "", phone: "", role: "customer", password: "" };

/** Add / Edit drawer. */
function UserForm({
  editing,
  onClose,
  onSaved,
}: {
  editing: Editing | null;
  onClose: () => void;
  onSaved: (account: AdminAccount, isNew: boolean) => void;
}) {
  const account = editing?.account;
  const isNew = !account;
  const [form, setForm] = useState<UserInput>(emptyForm);
  const [errors, setErrors] = useState<UserErrors>({});
  const [formError, setFormError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);

  // Start from the account being edited (or a blank form) each time the drawer opens.
  useEffect(() => {
    if (!editing) return;
    setForm(
      editing.account
        ? { name: editing.account.name, email: editing.account.email, phone: editing.account.phone ?? "", role: editing.account.role, password: "" }
        : emptyForm,
    );
    setErrors({});
    setFormError("");
    setShowPassword(false);
  }, [editing]);

  const set = (field: UserField) => (value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }));
  };

  async function save() {
    if (saving) return;
    const input = cleanUserInput(form);
    const found = userInputErrors(input, isNew);
    setErrors(found);
    setFormError("");
    const first = Object.keys(found)[0];
    if (first) {
      document.getElementById(`user-${first}`)?.focus();
      return;
    }
    setSaving(true);
    try {
      const data = isNew
        ? await usersRequest<{ account: AdminAccount }>("/api/admin/users", input)
        : await usersRequest<{ account: AdminAccount }>(`/api/admin/users/${account.id}`, { action: "update", ...input });
      onSaved(data.account, isNew);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The change could not be saved.";
      if (error instanceof RequestError && error.field) {
        setErrors({ [error.field]: message });
        document.getElementById(`user-${error.field}`)?.focus();
      } else {
        setFormError(message);
      }
    } finally {
      setSaving(false);
    }
  }

  const roleLocked = Boolean(account?.isYou);

  return (
    <Drawer
      open={Boolean(editing)}
      onClose={() => !saving && onClose()}
      title={isNew ? "Add user" : `Edit ${account.name}`}
      subtitle={isNew ? "Create an account. Share the email and password with the person so they can sign in." : account.email}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save} disabled={saving}>
            {saving ? "Saving…" : isNew ? "Add user" : "Save changes"}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        {formError && (
          <p role="alert" className="m-0 rounded-xl border border-[#f1c9c9] bg-[#fdf3f3] px-4 py-3 text-[14px] text-[#9b2c2c]">
            {formError}
          </p>
        )}
        <Field label="Full name" htmlFor="user-name" error={errors.name}>
          <input id="user-name" className={inputClass} value={form.name} onChange={(event) => set("name")(event.target.value)} autoComplete="off" />
        </Field>
        <Field label="Email" htmlFor="user-email" error={errors.email} hint={isNew ? "They sign in with this email." : undefined}>
          <input id="user-email" type="email" className={inputClass} value={form.email} onChange={(event) => set("email")(event.target.value)} autoComplete="off" />
        </Field>
        <Field label="Phone (optional)" htmlFor="user-phone" error={errors.phone}>
          <input id="user-phone" type="tel" className={inputClass} value={form.phone} onChange={(event) => set("phone")(event.target.value)} placeholder="+49 151 23456789" autoComplete="off" />
        </Field>
        <Field
          label="Role"
          htmlFor="user-role"
          error={errors.role}
          hint={roleLocked ? "You can't change your own role." : form.role === "admin" ? "Admins can open this dashboard and manage products, orders, messages and users." : "Customers can shop and see their own account."}
        >
          <select id="user-role" className={inputClass} value={form.role} disabled={roleLocked} onChange={(event) => set("role")(event.target.value as UserRole)}>
            <option value="customer">Customer</option>
            <option value="admin">Admin</option>
          </select>
        </Field>
        <Field
          label={isNew ? "Password" : "New password (optional)"}
          htmlFor="user-password"
          error={errors.password}
          hint={
            isNew
              ? "At least 8 characters with a letter and a number."
              : account.isYou
                ? "Leave empty to keep your current password."
                : "Leave empty to keep their password. A new password signs them out on every device."
          }
        >
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <input
                id="user-password"
                type={showPassword ? "text" : "password"}
                className={inputClass + " pr-11"}
                value={form.password}
                onChange={(event) => set("password")(event.target.value)}
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-taupe hover:bg-[#f6eeec] hover:text-burgundy"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            <Button
              onClick={() => {
                set("password")(generatePassword());
                setShowPassword(true);
              }}
            >
              <KeyRound size={15} aria-hidden="true" /> Generate
            </Button>
          </div>
        </Field>
        {/* Lets Enter submit the form. */}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Drawer>
  );
}

export default function UsersPage() {
  const { orders } = useStore();
  const toast = useToast();
  const [accounts, setAccounts] = useState<AdminAccount[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<RoleFilter>("all");
  // ?q= (e.g. from the Messages inbox) fills in the search.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q");
    if (q) setQuery(q);
  }, []);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [roleChange, setRoleChange] = useState<RoleChange | null>(null);
  const [deleting, setDeleting] = useState<AdminAccount | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/admin/users", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { accounts?: AdminAccount[]; error?: string };
      if (!response.ok || !data.accounts) throw new Error(data.error ?? "Could not load users.");
      setAccounts(data.accounts);
      setLoadError("");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load users.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Load now, every 30 seconds, and when the admin comes back to this tab,
  // so new sign-ups and sign-ins show up without reloading the page.
  useEffect(() => {
    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const rows = useMemo(() => {
    const byEmail = new Map<string, Row>();
    for (const account of accounts ?? []) {
      byEmail.set(account.email, {
        key: account.id,
        account,
        name: account.name,
        email: account.email,
        phone: account.phone ?? "",
        orders: [],
        spent: 0,
      });
    }
    for (const order of orders) {
      const email = order.customerEmail.trim().toLowerCase();
      const key = email || order.customer;
      const row = byEmail.get(key) ?? {
        key: `guest:${key}`,
        name: order.customer || "Guest",
        email: order.customerEmail,
        phone: order.customerPhone,
        orders: [],
        spent: 0,
      };
      row.orders.push(order);
      if (order.status !== "Cancelled") row.spent += order.total;
      byEmail.set(key, row);
    }
    // Accounts in sign-in order (as the server sent them), then guests.
    return [...byEmail.values()];
  }, [accounts, orders]);

  const accountList = accounts ?? [];
  const admins = accountList.filter((account) => account.role === "admin").length;
  const customers = accountList.length - admins;
  const activeThisWeek = accountList.filter(
    (account) => account.lastLoginAt && Date.now() - new Date(account.lastLoginAt).getTime() < WEEK_MS,
  ).length;

  const term = query.trim().toLowerCase();
  const visible = rows.filter(
    (row) =>
      (filter === "all" || row.account?.role === filter) &&
      `${row.name} ${row.email} ${row.phone}`.toLowerCase().includes(term),
  );
  const open = rows.find((row) => row.key === openKey);

  /** Puts a changed account back into the list. */
  const replaceAccount = (account: AdminAccount) =>
    setAccounts((current) => current?.map((entry) => (entry.id === account.id ? account : entry)) ?? current);

  async function confirmRoleChange() {
    if (!roleChange || busy) return;
    const { account, action } = roleChange;
    setBusy(true);
    try {
      const data = await usersRequest<{ account: AdminAccount }>(`/api/admin/users/${account.id}`, { action });
      replaceAccount(data.account);
      toast(action === "make-admin" ? `${account.name} is now an admin.` : `${account.name} is now a customer.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "The role could not be changed.", "error");
    } finally {
      setBusy(false);
      setRoleChange(null);
    }
  }

  async function confirmDelete() {
    if (!deleting || busy) return;
    const account = deleting;
    setBusy(true);
    try {
      await usersRequest(`/api/admin/users/${account.id}`, { action: "delete" });
      setAccounts((current) => current?.filter((entry) => entry.id !== account.id) ?? current);
      if (openKey === account.id) setOpenKey(null);
      toast(`${account.name}'s account was deleted.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "The account could not be deleted.", "error");
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  }

  function onSaved(account: AdminAccount, isNew: boolean) {
    if (isNew) setAccounts((current) => [account, ...(current ?? [])]);
    else replaceAccount(account);
    setEditing(null);
    toast(isNew ? `${account.name} was added.` : "Changes saved.");
  }

  /** Edit / role / delete buttons for one account. */
  function actions(account: AdminAccount) {
    const stop = (fn: () => void) => (event: React.MouseEvent) => {
      event.stopPropagation();
      fn();
    };
    const makeAdmin = account.role !== "admin";
    return (
      <div className="flex items-center justify-end gap-1.5">
        {account.isYou ? (
          <span className="mr-1 text-[12px] text-taupe">That&apos;s you</span>
        ) : (
          <Button size="sm" variant={makeAdmin ? "secondary" : "ghost"} onClick={stop(() => setRoleChange({ account, action: makeAdmin ? "make-admin" : "remove-admin" }))}>
            {makeAdmin ? "Make admin" : "Remove admin"}
          </Button>
        )}
        <Button size="sm" variant="ghost" aria-label={`Edit ${account.name}`} title="Edit" onClick={stop(() => setEditing({ account }))}>
          <Pencil size={15} aria-hidden="true" />
        </Button>
        {!account.isYou && (
          <Button size="sm" variant="ghost" aria-label={`Delete ${account.name}`} title="Delete" className="hover:!text-[#9b1c2e]" onClick={stop(() => setDeleting(account))}>
            <Trash2 size={15} aria-hidden="true" />
          </Button>
        )}
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="Users"
        description="Everyone with an account, most recent sign-in first. Add, edit or delete accounts and choose who is an admin."
        actions={
          <>
            <Button onClick={load} disabled={refreshing}>
              <RefreshCw size={15} aria-hidden="true" className={refreshing ? "animate-spin" : ""} />
              Refresh
            </Button>
            <Button variant="primary" onClick={() => setEditing({})}>
              <Plus size={16} aria-hidden="true" />
              Add user
            </Button>
          </>
        }
      />

      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <StatCard icon={Users} label="Users" value={accounts ? accountList.length : "…"} hint={accounts ? `${customers} customers · ${admins} admins` : undefined} />
        <StatCard
          icon={Activity}
          label="Signed in this week"
          value={accounts ? activeThisWeek : "…"}
          hint={accountList.length ? `${Math.round((activeThisWeek / accountList.length) * 100)}% of users` : undefined}
          tone="green"
        />
        <StatCard icon={ShieldCheck} label="Admins" value={accounts ? admins : "…"} tone="amber" />
      </div>

      {loadError && (
        <p role="alert" className="mb-4 rounded-xl border border-[#f1c9c9] bg-[#fdf3f3] px-4 py-3 text-[14px] text-[#9b2c2c]">
          {loadError}
        </p>
      )}

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-[#f1e8e5] p-4">
          <div className="min-w-[220px] flex-1">
            <SearchInput label="Search users" placeholder="Search by name, email or phone" value={query} onChange={setQuery} />
          </div>
          <Tabs
            label="Filter by role"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All", count: rows.length },
              { value: "customer", label: "Customers", count: customers },
              { value: "admin", label: "Admins", count: admins },
            ]}
          />
        </div>
        {visible.length ? (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>User</th>
                  <th className={thClass}>Role</th>
                  <th className={thClass}>Last sign-in</th>
                  <th className={thClass}>Joined</th>
                  <th className={thClass}>Orders</th>
                  <th className={thClass}>Spent</th>
                  <th className={thClass}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.key} onClick={() => setOpenKey(row.key)} className="cursor-pointer transition-colors hover:bg-[#fdfaf8]">
                    <td className={tdClass}>
                      <button type="button" onClick={() => setOpenKey(row.key)} className="flex items-center gap-3 text-left">
                        <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-[#f6eeec] text-[12px] font-semibold text-burgundy" aria-hidden="true">
                          {initials(row.name)}
                        </span>
                        <span className="min-w-0">
                          <span className="block font-medium hover:text-burgundy">{row.name}</span>
                          <span className="block text-[12px] text-taupe">{row.email || "No email"}</span>
                        </span>
                      </button>
                    </td>
                    <td className={tdClass}>
                      {!row.account ? (
                        <Badge tone="grey">Guest</Badge>
                      ) : row.account.role === "admin" ? (
                        <Badge tone="burgundy">Admin</Badge>
                      ) : (
                        <Badge tone="neutral">Customer</Badge>
                      )}
                    </td>
                    <td className={tdClass + " whitespace-nowrap text-taupe"}>{row.account ? whenAgo(row.account.lastLoginAt) : "—"}</td>
                    <td className={tdClass + " whitespace-nowrap text-taupe"}>{row.account ? dateFormat.format(new Date(row.account.createdAt)) : "—"}</td>
                    <td className={tdClass}>{row.orders.length}</td>
                    <td className={tdClass + " font-medium [font-variant-numeric:tabular-nums]"}>{money(row.spent)}</td>
                    <td className={tdClass + " text-right"}>{row.account && actions(row.account)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={Users}
            title={!accounts && !loadError ? "Loading users…" : rows.length ? "No users match" : "No users yet"}
            text={rows.length ? "Try another search or filter." : "Accounts appear here as soon as someone signs up, or add one yourself."}
          />
        )}
      </Card>

      {/* Details */}
      <Drawer
        open={Boolean(open)}
        onClose={() => setOpenKey(null)}
        title={open?.name ?? "User"}
        subtitle={open && `${open.email}${open.phone ? ` · ${open.phone}` : ""}`}
        footer={
          open?.account && (
            <>
              {!open.account.isYou && (
                <Button variant="danger" className="mr-auto" onClick={() => open.account && setDeleting(open.account)}>
                  <Trash2 size={15} aria-hidden="true" /> Delete user
                </Button>
              )}
              <Button variant="primary" onClick={() => open.account && setEditing({ account: open.account })}>
                <Pencil size={15} aria-hidden="true" /> Edit details
              </Button>
            </>
          )
        }
      >
        {open && (
          <div className="grid gap-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Role", open.account ? (open.account.role === "admin" ? "Admin" : "Customer") : "Guest"],
                ["Last sign-in", open.account ? whenAgo(open.account.lastLoginAt) : "—"],
                ["Orders", String(open.orders.length)],
                ["Spent", money(open.spent)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-2xl border border-[#eadfdc] bg-white p-4">
                  <p className="m-0 text-[12px] text-taupe">{label}</p>
                  <p className="m-0 mt-1 truncate text-[16px] font-semibold">{value}</p>
                </div>
              ))}
            </div>

            {open.account && (
              <Card title="Access">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="m-0 max-w-[340px] text-[14px] text-taupe">
                    {open.account.role === "admin"
                      ? "Can open this dashboard, edit products and orders, answer messages and manage users."
                      : "Can shop and see their own account. Make them an admin to give them this dashboard."}
                  </p>
                  {open.account.isYou ? (
                    <span className="text-[12px] text-taupe">That&apos;s you</span>
                  ) : (
                    <Button
                      variant={open.account.role === "admin" ? "ghost" : "secondary"}
                      onClick={() =>
                        open.account &&
                        setRoleChange({ account: open.account, action: open.account.role === "admin" ? "remove-admin" : "make-admin" })
                      }
                    >
                      {open.account.role === "admin" ? "Remove admin" : "Make admin"}
                    </Button>
                  )}
                </div>
              </Card>
            )}

            {open.account && open.account.role === "customer" && (
              <Link
                href={`/admin/messages?q=${encodeURIComponent(open.email)}`}
                className="flex items-center gap-3 rounded-2xl border border-[#eadfdc] bg-white px-5 py-4 text-[14px] font-medium text-charcoal transition-colors hover:border-burgundy hover:text-burgundy"
              >
                <MessageSquare size={17} aria-hidden="true" /> Open messages with {open.name.split(" ")[0]}
              </Link>
            )}

            <Card title="Order history" padded={false}>
              {open.orders.length ? (
                <ul className="m-0 list-none p-0">
                  {open.orders.map((order) => (
                    <li key={order.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f3ebe8] px-5 py-3.5 last:border-b-0">
                      <span>
                        <span className="block font-medium">{formatOrderId(order.id)}</span>
                        <span className="block text-[12px] text-taupe">
                          {order.date} · {order.items.reduce((sum, item) => sum + item.qty, 0)} items
                        </span>
                      </span>
                      <span className="flex items-center gap-3">
                        <span className="font-medium [font-variant-numeric:tabular-nums]">{money(order.total)}</span>
                        <Badge tone={orderStatusTone[order.status]}>{order.status}</Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="m-0 px-5 py-4 text-[14px] text-taupe">No orders placed in this browser yet.</p>
              )}
            </Card>
          </div>
        )}
      </Drawer>

      <UserForm editing={editing} onClose={() => setEditing(null)} onSaved={onSaved} />

      <ConfirmDialog
        open={Boolean(roleChange)}
        title={roleChange?.action === "make-admin" ? `Make ${roleChange.account.name} an admin?` : `Remove ${roleChange?.account.name ?? ""} as admin?`}
        text={
          roleChange?.action === "make-admin"
            ? `${roleChange.account.email} will be able to open this dashboard, change products and orders, read messages, and add, edit or delete users and admins.`
            : `${roleChange?.account.email ?? ""} will become a regular customer and lose access to this dashboard on their next page load.`
        }
        confirmLabel={busy ? "Saving…" : roleChange?.action === "make-admin" ? "Make admin" : "Remove admin"}
        onConfirm={confirmRoleChange}
        onCancel={() => !busy && setRoleChange(null)}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        title={`Delete ${deleting?.name ?? ""}?`}
        text={`This permanently deletes ${deleting?.email ?? "this account"}, signs them out everywhere and removes their messages and photos with the shop. It can't be undone.`}
        confirmLabel={busy ? "Deleting…" : "Delete user"}
        onConfirm={confirmDelete}
        onCancel={() => !busy && setDeleting(null)}
      />
    </>
  );
}
