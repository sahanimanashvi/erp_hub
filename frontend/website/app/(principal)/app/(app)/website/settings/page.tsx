"use client";

import { useState } from "react";
import { api } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { Button, Card, ErrorState, PageHeader, Spinner } from "@principal/components/ui";
import { useSiteMutation, useSiteSettings } from "@principal/lib/site";
import { useAuth } from "@principal/lib/auth";
import { DesignTabs } from "@principal/components/DesignTabs";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}

const str = (o: Record<string, unknown>, k: string) => String(o?.[k] ?? "");

/** Two letters for a logo tile, as the site's crest takes them (site.py initials_of). */
function initials(name: string): string {
  const filler = new Set(["the", "of", "and", "&", "school", "public", "senior", "secondary", "high", "higher", "academy", "international", "convent", "vidyalaya", "college"]);
  const words = name.replace(/\./g, " ").split(/\s+/).filter((w) => /^[a-z]/i.test(w));
  const main = words.filter((w) => !filler.has(w.toLowerCase()));
  const use = main.length ? main : words;
  return (use.length >= 2 ? use[0]![0]! + use[1]![0]! : (use[0] ?? "").slice(0, 2)).toUpperCase();
}

/**
 * Site-wide settings: the header/footer content and the palette every template
 * reads. Colours are stored as hex here and converted to CSS custom properties
 * by the renderer, which is what lets one built app serve every school in its
 * own colours.
 */
export default function WebsiteSettingsPage() {
  const [toast, notify] = useToast();
  const settings = useSiteSettings();
  const save = useSiteMutation((body: { theme: Record<string, unknown>; content: Record<string, unknown> }) =>
    api.updateSiteSettings(body),
  );

  if (settings.isLoading) return <Spinner />;
  if (settings.error) return <ErrorState message={(settings.error as Error).message} />;

  return <SettingsForm key={settings.data!.school_id} initial={settings.data!} onSave={save} notify={notify} toast={toast} />;
}

function SettingsForm({
  initial,
  onSave,
  notify,
  toast,
}: {
  initial: NonNullable<ReturnType<typeof useSiteSettings>["data"]>;
  onSave: ReturnType<typeof useSiteMutation<{ theme: Record<string, unknown>; content: Record<string, unknown> }, unknown>>;
  notify: (m: string) => void;
  toast: string;
}) {
  const schoolName = useAuth().activeSchool?.school_name ?? "";
  const c = initial.content ?? {};
  const t = initial.theme ?? {};

  const [tagline, setTagline] = useState(str(c, "tagline"));
  const [logoUrl, setLogoUrl] = useState(str(c, "logo_url"));
  const [address, setAddress] = useState(str(c, "address"));
  const [phone, setPhone] = useState(str(c, "phone"));
  const [email, setEmail] = useState(str(c, "email"));
  const [accent, setAccent] = useState(str(t, "accent") || "#1d4ed8");
  const [ink, setInk] = useState(str(t, "ink") || "#0f172a");
  const [surface, setSurface] = useState(str(t, "surface") || "#f8fafc");

  // The same checks the API makes (site.py check_contact): Principal BUG-135.
  const phoneDigits = phone.replace(/\D/g, "");
  const phoneBad = !!phone.trim() && (!/^\+?[0-9][0-9 -]{8,14}[0-9]$/.test(phone.trim()) || phoneDigits.length < 10 || phoneDigits.length > 13);
  const emailBad = !!email.trim() && !/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(email.trim());
  const hexBad = [accent, ink, surface].some((h) => !/^#[0-9a-fA-F]{6}$/.test(h));
  const [uploading, setUploading] = useState(false);

  /** A logo from the computer, kept in the school's media library (BUG-137). */
  async function uploadLogo(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return notify(`${file.name} is not an image. Use a PNG, JPEG, WebP or SVG.`);
    if (file.size > 8 * 1024 * 1024) return notify("That image is over 8 MB. Try a smaller one.");
    setUploading(true);
    try {
      const data_b64 = await new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result));
        fr.onerror = () => reject(new Error("That file could not be read."));
        fr.readAsDataURL(file);
      });
      const media = await api.uploadSiteMedia({ filename: file.name, content_type: file.type, data_b64 });
      setLogoUrl(media.url);
      notify("Logo uploaded. Save settings to keep it");
    } catch (e) {
      notify(e instanceof Error ? e.message : "That image could not be uploaded.");
    } finally {
      setUploading(false);
    }
  }

  async function submit() {
    if (phoneBad) return notify("Enter the phone as a number of 10 to 13 digits");
    if (emailBad) return notify("Enter a full e-mail address, like office@school.in");
    if (hexBad) return notify("Each colour is a # followed by six hex digits, like #1d4ed8");
    try {
      await onSave.mutateAsync({
        theme: { accent, ink, surface },
        content: { tagline, logo_url: logoUrl, address, phone, email },
      });
      notify("Saved — publish to make it live");
    } catch (e) {
      notify((e as Error).message);
    }
  }

  return (
    <div className="w-full space-y-6">
      <DesignTabs current="settings" />
      <PageHeader title="Site settings" />

      <Card className="space-y-4">
        <p className="text-sm font-semibold text-slate-900">Identity</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Lbl>Tagline</Lbl>
            <input className={inp} value={tagline} maxLength={160} onChange={(e) => setTagline(e.target.value)} placeholder="Nurturing minds since 1998" />
          </div>
          <div>
            <Lbl>Logo</Lbl>
            <div className="flex items-center gap-2">
              <label className={`inline-flex h-11 shrink-0 cursor-pointer items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 ${uploading ? "pointer-events-none opacity-60" : ""}`}>
                {uploading ? "Uploading…" : "Upload logo"}
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => { void uploadLogo(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <input className={inp} value={logoUrl} maxLength={500} onChange={(e) => setLogoUrl(e.target.value)} placeholder="or paste an image link, https://…" />
            </div>
            <p className="mt-1 text-xs text-slate-400">A square image works best; it is kept in the website's media library.</p>
          </div>
        </div>
      </Card>

      <Card className="space-y-4">
        <p className="text-sm font-semibold text-slate-900">Colours</p>
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: "Accent", value: accent, set: setAccent, hint: "Buttons, links, highlights" },
            { label: "Text", value: ink, set: setInk, hint: "Headings and body copy" },
            { label: "Background", value: surface, set: setSurface, hint: "Section grounds" },
          ].map((f) => (
            <div key={f.label}>
              <Lbl>{f.label}</Lbl>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={f.value}
                  onChange={(e) => f.set(e.target.value)}
                  className="h-11 w-12 shrink-0 cursor-pointer rounded-lg border border-slate-200 bg-white p-1"
                />
                <input className={inp} value={f.value} onChange={(e) => f.set(e.target.value)} />
              </div>
              <p className="mt-1 text-xs text-slate-400">{f.hint}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card className="space-y-4">
        <p className="text-sm font-semibold text-slate-900">Contact</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Lbl>Address</Lbl>
            <input className={inp} value={address} maxLength={300} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div>
            <Lbl>Phone</Lbl>
            <input className={`${inp} ${phoneBad ? "border-rose-400 bg-rose-50" : ""}`} value={phone} inputMode="tel" maxLength={18} onChange={(e) => setPhone(e.target.value.replace(/[^\d+ -]/g, ""))} placeholder="9876543210" />
            {phoneBad && <p className="mt-1 text-xs text-rose-600">A phone number of 10 to 13 digits.</p>}
          </div>
          <div>
            <Lbl>Email</Lbl>
            <input className={`${inp} ${emailBad ? "border-rose-400 bg-rose-50" : ""}`} type="email" value={email} maxLength={120} onChange={(e) => setEmail(e.target.value.trim())} placeholder="office@school.in" />
            {emailBad && <p className="mt-1 text-xs text-rose-600">A full e-mail address, with @ and a domain.</p>}
          </div>
        </div>
      </Card>

      {/* How the header and footer will look with these settings (Principal BUG-140). */}
      <Card className="space-y-3">
        <p className="text-sm font-semibold text-slate-900">Preview</p>
        <div className="overflow-hidden rounded-xl border border-slate-200" style={{ background: hexBad ? undefined : surface, color: hexBad ? undefined : ink }} data-testid="settings-preview">
          <div className="flex items-center gap-3 px-5 py-4" style={{ borderBottom: `3px solid ${hexBad ? "#cbd5e1" : accent}` }}>
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt="" className="h-11 w-11 rounded-lg object-contain" />
            ) : (
              <span className="grid h-11 w-11 place-items-center rounded-lg text-sm font-bold text-white" style={{ background: hexBad ? "#94a3b8" : accent }}>{initials(schoolName)}</span>
            )}
            <div className="min-w-0">
              <p className="truncate text-base font-bold">{schoolName || "Your school"}</p>
              <p className="truncate text-xs opacity-70">{tagline || "Your tagline"}</p>
            </div>
            <span className="ml-auto rounded-lg px-3 py-1.5 text-xs font-semibold text-white" style={{ background: hexBad ? "#94a3b8" : accent }}>Admissions</span>
          </div>
          <div className="grid gap-1 px-5 py-4 text-xs opacity-80 sm:grid-cols-3">
            <p>{address || <span className="opacity-60">Address not set</span>}</p>
            <p>{phone || <span className="opacity-60">Phone not set</span>}</p>
            <p>{email || <span className="opacity-60">E-mail not set</span>}</p>
          </div>
        </div>
        <p className="text-xs text-slate-400">The site's footer shows the address, phone and e-mail above; anything left blank is left off, never filled with sample text.</p>
      </Card>

      <div className="flex justify-end">
        <Button onClick={submit} disabled={onSave.isPending || uploading}>
          Save settings
        </Button>
      </div>

      <Toast message={toast} />
    </div>
  );
}
