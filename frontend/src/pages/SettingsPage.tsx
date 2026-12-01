import { FormEvent, useEffect, useState } from "react";
import { Check, CircleAlert, Hourglass, Timer } from "lucide-react";
import { api } from "../lib/api";

export function SettingsPage() {
  const [minutes, setMinutes] = useState("");
  const [perPatient, setPerPatient] = useState("");
  type Settings = { autoMissMinutes: number; avgServiceMinutes: number };
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    api<Settings>("/api/settings")
      .then((s) => {
        setMinutes(String(s.autoMissMinutes));
        setPerPatient(String(s.avgServiceMinutes));
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load settings."));
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    try {
      const saved = await api<Settings>("/api/settings", {
        method: "PUT",
        body: JSON.stringify({
          autoMissMinutes: Number(minutes),
          avgServiceMinutes: Number(perPatient),
        }),
      });
      setMinutes(String(saved.autoMissMinutes));
      setPerPatient(String(saved.avgServiceMinutes));
      setMessage("Settings saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save settings.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <span className="eyebrow">ADMIN</span>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-800">Settings</h1>
      <p className="mt-1 text-sm text-slate-400">Rules that apply to the whole queue.</p>
      {error && (
        <div
          role="alert"
          className="mt-5 flex items-center gap-2 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          <CircleAlert size={17} />
          {error}
        </div>
      )}
      {message && (
        <div
          role="status"
          className="mt-5 flex items-center gap-2 rounded-xl bg-clinic-50 px-4 py-3 text-sm text-clinic-800"
        >
          <Check size={17} />
          {message}
        </div>
      )}
      <form
        onSubmit={(event) => void save(event)}
        className="mt-6 rounded-[24px] border border-slate-100 bg-white p-6 shadow-card"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <Timer size={16} className="text-clinic-700" /> Auto-mark as missed
        </div>
        <p className="mt-1 text-xs text-slate-400">
          A called patient who has not checked in within this many minutes is marked missed
          automatically and their room is freed. Set 0 to turn this off.
        </p>
        <label
          htmlFor="auto-miss"
          className="mb-1.5 mt-5 block text-xs font-semibold text-slate-500"
        >
          Minutes after being called
        </label>
        <input
          id="auto-miss"
          type="number"
          min={0}
          max={480}
          step={1}
          required
          value={minutes}
          onChange={(event) => setMinutes(event.target.value)}
          className="text-input h-10 w-32"
        />

        <div className="mt-8 flex items-center gap-2 border-t border-slate-100 pt-6 text-sm font-semibold text-slate-700">
          <Hourglass size={16} className="text-clinic-700" /> Estimated wait time
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Each patient ahead of someone adds this many minutes to their estimated wait. For example,
          with 15, a patient with 3 people ahead sees about 45 minutes.
        </p>
        <label
          htmlFor="avg-service"
          className="mb-1.5 mt-5 block text-xs font-semibold text-slate-500"
        >
          Minutes per patient
        </label>
        <input
          id="avg-service"
          type="number"
          min={1}
          max={240}
          step={1}
          required
          value={perPatient}
          onChange={(event) => setPerPatient(event.target.value)}
          className="text-input h-10 w-32"
        />

        <div className="mt-7">
          <button
            disabled={pending || minutes === "" || perPatient === ""}
            className="primary-button h-10"
          >
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
