import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  Ban,
  Check,
  CircleAlert,
  KeyRound,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";

interface TeamMember {
  _id: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  createdAt: string;
}

export function TeamPage() {
  const { staff: me } = useAuth();
  const [busyId, setBusyId] = useState("");
  const [dialog, setDialog] = useState<{ person: TeamMember; mode: "edit" | "password" } | null>(
    null,
  );
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [staff, setStaff] = useState<TeamMember[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  const load = useCallback(async () => {
    try {
      setStaff(await api<TeamMember[]>("/api/staff"));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load staff.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function manage(person: TeamMember, operation: () => Promise<unknown>, success: string) {
    setBusyId(person._id);
    setError("");
    setMessage("");
    try {
      await operation();
      setMessage(success);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That action could not be completed.");
    } finally {
      setBusyId("");
    }
  }

  function toggleActive(person: TeamMember) {
    const next = !person.isActive;
    void manage(
      person,
      () =>
        api(`/api/staff/${person._id}/active`, {
          method: "PATCH",
          body: JSON.stringify({ isActive: next }),
        }),
      `${person.name} ${next ? "reactivated" : "deactivated"}.`,
    );
  }

  function openDialog(person: TeamMember, mode: "edit" | "password") {
    setDialog({ person, mode });
    setEditName(person.name);
    setEditEmail(person.email);
    setNewPassword("");
    setDialogError("");
  }

  async function submitDialog(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog) return;
    const { person, mode } = dialog;
    setBusyId(person._id);
    setDialogError("");
    try {
      if (mode === "edit") {
        await api(`/api/staff/${person._id}`, {
          method: "PATCH",
          body: JSON.stringify({ name: editName, email: editEmail }),
        });
        setMessage(`${editName.trim()} updated.`);
      } else {
        await api(`/api/staff/${person._id}/password`, {
          method: "PATCH",
          body: JSON.stringify({ password: newPassword }),
        });
        setMessage(`New password set for ${person.name}. They have been signed out.`);
      }
      setError("");
      setDialog(null);
      await load();
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : "That action could not be completed.");
    } finally {
      setBusyId("");
    }
  }

  function deletePerson(person: TeamMember) {
    if (!window.confirm(`Permanently delete ${person.name}? This cannot be undone.`)) return;
    void manage(
      person,
      () => api(`/api/staff/${person._id}`, { method: "DELETE" }),
      `${person.name} deleted.`,
    );
  }

  async function createStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    try {
      await api("/api/staff", { method: "POST", body: JSON.stringify({ name, email, password }) });
      setName("");
      setEmail("");
      setPassword("");
      setMessage("Receptionist account created.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create account.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      <div>
        <span className="eyebrow">ADMIN · TEAM</span>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-800">Clinic team</h1>
        <p className="mt-1 text-sm text-slate-400">Give the front desk the access they need.</p>
      </div>
      <div className="mt-6 grid items-start gap-5 lg:grid-cols-[1fr_.82fr]">
        <section className="overflow-hidden rounded-[24px] border border-slate-100 bg-white shadow-card">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-5 sm:px-7">
            <div>
              <h2 className="text-lg font-semibold text-slate-800">Staff accounts</h2>
              <p className="mt-0.5 text-xs text-slate-400">{staff.length} team members</p>
            </div>
            <span className="rounded-xl bg-clinic-50 p-2.5 text-clinic-700">
              <Users size={18} />
            </span>
          </div>
          {error && (
            <div
              role="alert"
              className="mx-5 mt-4 flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-700 sm:mx-7"
            >
              <CircleAlert size={15} />
              {error}
            </div>
          )}
          {message && (
            <div
              role="status"
              className="mx-5 mt-4 flex items-center gap-2 rounded-xl bg-clinic-50 px-3 py-2.5 text-sm text-clinic-800 sm:mx-7"
            >
              <Check size={15} />
              {message}
            </div>
          )}
          <div className="divide-y divide-slate-100 px-5 sm:px-7">
            {staff.map((person) => (
              <div key={person._id} className="flex items-center gap-3 py-4">
                <span className="table-avatar h-10 w-10 text-sm">
                  {person.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <b className="block truncate text-sm text-slate-700">{person.name}</b>
                  <span className="block truncate text-xs text-slate-400">{person.email}</span>
                </div>
                <span className="hidden rounded-full bg-clinic-50 px-2.5 py-1 text-[10px] font-semibold capitalize text-clinic-700 sm:inline-flex">
                  {person.role}
                </span>
                {person.role !== "admin" && person._id !== me?.id && (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => openDialog(person, "edit")}
                      aria-label={`Edit ${person.name}`}
                      title="Edit name and email"
                      className="small-action w-[34px] justify-center !px-0"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      onClick={() => openDialog(person, "password")}
                      aria-label={`Set a new password for ${person.name}`}
                      title="Set a new password"
                      className="small-action w-[34px] justify-center !px-0"
                    >
                      <KeyRound size={14} />
                    </button>
                    <button
                      disabled={busyId === person._id}
                      onClick={() => toggleActive(person)}
                      className="small-action"
                    >
                      {person.isActive ? (
                        <>
                          <Ban size={13} /> Deactivate
                        </>
                      ) : (
                        <>
                          <RotateCcw size={13} /> Activate
                        </>
                      )}
                    </button>
                    <button
                      disabled={busyId === person._id}
                      onClick={() => deletePerson(person)}
                      aria-label={`Delete ${person.name}`}
                      title="Delete account"
                      className="small-action small-action-pause w-[34px] justify-center !px-0"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                )}
                <span
                  className={`h-2 w-2 rounded-full ${person.isActive ? "bg-clinic-500" : "bg-slate-300"}`}
                  title={person.isActive ? "Active" : "Inactive"}
                />
              </div>
            ))}
            {staff.length === 0 && (
              <p className="py-10 text-center text-sm text-slate-400">No staff accounts yet.</p>
            )}
          </div>
        </section>
        <section className="rounded-[24px] border border-slate-100 bg-white p-5 shadow-card sm:p-7">
          <div className="mb-6 flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-clinic-100 text-clinic-700">
              <ShieldCheck size={19} />
            </span>
            <div>
              <h2 className="font-semibold text-slate-800">Add a receptionist</h2>
              <p className="text-xs text-slate-400">They’ll be able to manage today’s queue.</p>
            </div>
          </div>
          <form onSubmit={(event) => void createStaff(event)} className="space-y-4">
            <div>
              <label
                htmlFor="staff-name"
                className="mb-1.5 block text-xs font-semibold text-slate-500"
              >
                Name
              </label>
              <input
                id="staff-name"
                required
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="text-input"
                placeholder="Jordan Lee"
              />
            </div>
            <div>
              <label
                htmlFor="staff-email"
                className="mb-1.5 block text-xs font-semibold text-slate-500"
              >
                Email
              </label>
              <input
                id="staff-email"
                required
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="text-input"
                placeholder="jordan@clinic.com"
              />
            </div>
            <div>
              <label
                htmlFor="staff-password"
                className="mb-1.5 block text-xs font-semibold text-slate-500"
              >
                Password
              </label>
              <input
                id="staff-password"
                required
                minLength={8}
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="text-input"
                placeholder="At least 8 characters"
              />
            </div>
            <button disabled={pending} className="primary-button mt-1 w-full">
              {pending ? (
                "Creating account…"
              ) : (
                <>
                  <Plus size={16} /> Create receptionist account
                </>
              )}
            </button>
          </form>
          <p className="mt-4 text-center text-[11px] text-slate-400">
            Role is limited to receptionist for safety.
          </p>
        </section>
      </div>
      {dialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="staff-dialog-title"
          onClick={() => setDialog(null)}
        >
          <form
            onSubmit={(event) => void submitDialog(event)}
            className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-soft"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="staff-dialog-title" className="text-lg font-semibold text-slate-800">
              {dialog.mode === "edit" ? "Edit account" : "Set a new password"}
            </h2>
            <p className="mt-1 text-sm text-slate-500">{dialog.person.name}</p>
            {dialogError && (
              <div
                role="alert"
                className="mt-4 flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-700"
              >
                <CircleAlert size={15} />
                {dialogError}
              </div>
            )}
            {dialog.mode === "edit" ? (
              <div className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="edit-name"
                    className="mb-1.5 block text-xs font-semibold text-slate-500"
                  >
                    Name
                  </label>
                  <input
                    id="edit-name"
                    required
                    maxLength={100}
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    className="text-input"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-email"
                    className="mb-1.5 block text-xs font-semibold text-slate-500"
                  >
                    Email
                  </label>
                  <input
                    id="edit-email"
                    required
                    type="email"
                    value={editEmail}
                    onChange={(event) => setEditEmail(event.target.value)}
                    className="text-input"
                  />
                </div>
              </div>
            ) : (
              <div className="mt-5">
                <label
                  htmlFor="new-password"
                  className="mb-1.5 block text-xs font-semibold text-slate-500"
                >
                  New password
                </label>
                <input
                  id="new-password"
                  required
                  minLength={8}
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  className="text-input"
                  placeholder="At least 8 characters"
                />
                <p className="mt-2 text-xs text-slate-400">
                  They will be signed out and must log in with the new password.
                </p>
              </div>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setDialog(null)} className="secondary-button">
                Cancel
              </button>
              <button disabled={busyId === dialog.person._id} className="primary-button">
                {dialog.mode === "edit" ? "Save changes" : "Set password"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
