/**
 * Settings Screen - dark mode, kg or lbs, the daily targets, and Sign out
 *
 * Dark mode applies at once and is kept on the device (lib/theme.ts). The
 * targets are set by the coach: a client reads them here and can't change
 * them. Admins and coaches set their own here.
 *
 * ABSTRACTION: Uses db.settings and db.rateLimit APIs, never calls Supabase directly
 */

import React, { useState, useEffect } from 'react';
import { useRouter } from 'expo-router';
import { db } from '@/lib/database';
import { setTheme, useTheme } from '@/lib/theme';
import { toast } from '@/lib/toast';
import { useAuth } from '@/contexts/AuthContext';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import Input from '@/components/ui/Input';
import Switch from '@/components/ui/Switch';
import UnitToggle from '@/components/ui/UnitToggle';
import type { UserSettings, RateLimitStatus } from '@/types';
import { useMacroVisibility } from '@/utils/use-macro-visibility';

// Sanity bounds; values outside these are almost certainly typos
const LIMITS = {
  target_calories: { min: 500, max: 10000, label: 'Target calories' },
  maintenance_calories: { min: 500, max: 10000, label: 'Maintenance calories' },
  target_protein: { min: 20, max: 400, label: 'Target protein' },
} as const;

type FieldKey = keyof typeof LIMITS;

const FIELDS: { key: FieldKey; label: string; unit: string; hint: string; macro: 'calories' | 'protein' }[] = [
  { key: 'target_calories', label: 'Target calories', unit: 'cal/day', hint: 'Your daily calorie intake goal', macro: 'calories' },
  { key: 'maintenance_calories', label: 'Maintenance calories', unit: 'cal/day', hint: 'Calories to maintain your current weight', macro: 'calories' },
  { key: 'target_protein', label: 'Target protein', unit: 'g/day', hint: 'Your daily protein goal in grams', macro: 'protein' },
];

export default function SettingsScreen() {
  // Sign out lives here, at the foot of Settings (the screen headers no
  // longer carry it)
  const { signOut } = useAuth();
  // A number the coach has hidden is theirs to manage: its target is neither
  // shown here nor saved from here
  const visibility = useMacroVisibility();
  const fields = FIELDS.filter((field) => visibility[field.macro]);
  const managedByCoach =
    !visibility.calories && visibility.protein
      ? 'Your coach is managing your calorie targets.'
      : visibility.calories && !visibility.protein
        ? 'Your coach is managing your protein target.'
        : null;
  const router = useRouter();
  const theme = useTheme();
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [rateLimitStatus, setRateLimitStatus] = useState<RateLimitStatus | null>(null);
  // Fields held as strings so clearing/typing doesn't coerce to 0 mid-edit
  const [form, setForm] = useState<Record<FieldKey, string>>({
    target_calories: '',
    maintenance_calories: '',
    target_protein: '',
  });
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [loadedSettings, limitStatus] = await Promise.all([
        db.settings.get(),
        db.rateLimit.getStatus(),
      ]);

      setSettings(loadedSettings);
      setRateLimitStatus(limitStatus);
      setForm({
        target_calories: String(loadedSettings.target_calories),
        maintenance_calories: String(loadedSettings.maintenance_calories),
        target_protein: String(loadedSettings.target_protein),
      });
    } catch (error) {
      console.error('Error loading settings:', error);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Only the fields on screen are checked and saved; a hidden number's
  // target stays exactly as the coach set it
  const validate = (): Partial<Record<FieldKey, number>> | null => {
    const errors: Partial<Record<FieldKey, string>> = {};
    const values: Partial<Record<FieldKey, number>> = {};

    fields.forEach(({ key }) => {
      const { min, max, label } = LIMITS[key];
      const parsed = parseInt(form[key], 10);
      if (form[key].trim() === '' || isNaN(parsed)) {
        errors[key] = `${label} is required`;
      } else if (parsed < min || parsed > max) {
        errors[key] = `${label} must be between ${min} and ${max}`;
      } else {
        values[key] = parsed;
      }
    });

    setFieldErrors(errors);
    return Object.keys(errors).length > 0 ? null : values;
  };

  const handleSave = async () => {
    if (saving) return;

    const values = validate();
    if (!values) return;

    setSaving(true);
    try {
      await db.settings.update(values);

      setSaved(true);
      setTimeout(() => {
        setSaved(false);
        router.back();
      }, 1500);
    } catch (error) {
      console.error('Error saving settings:', error);
      toast.error('Could not save settings. Please try again.');
      setSaving(false);
    }
  };

  const updateField = (key: FieldKey, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  };

  if (loadError) {
    return (
      <div className="w-full flex flex-col items-center justify-center gap-3 h-[calc(100dvh-var(--safe-top))] bg-paper p-6">
        <div className="max-w-sm w-full bg-paper-raised rounded-card border border-line p-6 text-center">
          <p className="text-[15px] font-medium text-ink mb-1">Couldn&apos;t load settings</p>
          <p className="text-xs text-ink-muted mb-4">Check your connection and try again.</p>
          <div className="flex items-center gap-4">
            <Button className="flex-1" onClick={loadData}>
              Try again
            </Button>
            <Button variant="text" onClick={() => router.back()}>
              Back
            </Button>
          </div>
        </div>
        <Button variant="text" className="text-ink-soft" onClick={() => signOut()}>
          Sign out
        </Button>
      </div>
    );
  }

  if (loading || !settings || !rateLimitStatus) {
    return (
      <div className="w-full flex items-center justify-center h-[calc(100dvh-var(--safe-top))] bg-paper">
        <div className="flex items-center gap-2 text-ink-faint">
          <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
          <span className="text-sm">Loading…</span>
        </div>
      </div>
    );
  }

  const canEditTargets = rateLimitStatus.account_type === 'admin' || rateLimitStatus.account_type === 'coach';

  return (
    <div className="w-full flex flex-col h-[calc(100dvh-var(--safe-top))] bg-paper">
      {/* Header on the page: back and the title */}
      <header className="px-4 md:px-6 lg:px-8">
        <div className="max-w-2xl mx-auto flex items-center h-[52px] pt-2">
          <button
            onClick={() => router.back()}
            className="w-11 h-11 -ml-3 flex-shrink-0 flex items-center justify-center rounded-ctrl text-ink hover:bg-paper-inset active:bg-paper-deep transition duration-150"
            aria-label="Back"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <h1 className="t-title-sm">Settings</h1>
        </div>
      </header>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-4 md:px-6 lg:px-8 pt-3 pb-8">
        <div className="max-w-2xl mx-auto space-y-5">
          <Card className="divide-y divide-line-divider">
            <div className="pl-4 pr-3.5 py-2 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[15px] text-ink">Dark mode</div>
                <div className="text-xs text-ink-muted">On this device</div>
              </div>
              <Switch on={theme === 'dark'} onChange={(on) => setTheme(on ? 'dark' : 'light')} label="Dark mode" />
            </div>
            {/* kg | lbs for every weight, saved on the account */}
            <div className="pl-4 pr-3.5 min-h-[56px] py-2 flex items-center justify-between gap-4">
              <div className="text-[15px] text-ink">Weight</div>
              <UnitToggle />
            </div>
          </Card>

          {fields.length === 0 ? (
            <div className="rounded-card border border-line bg-paper-raised px-4 py-5 text-center animate-fade-in">
              <div className="text-[15px] font-medium text-ink">Your coach is managing your targets</div>
              <p className="mt-1 text-xs text-ink-muted leading-relaxed">
                Just keep logging what you eat. Your coach sees the details.
              </p>
            </div>
          ) : !canEditTargets ? (
            // A client's targets, to read
            <section>
              <h2 className="t-label px-0.5 mb-2">Your targets</h2>
              <Card className="divide-y divide-line-divider">
                {fields.map(({ key, label, unit, hint }) => (
                  <div key={key} className="px-4 min-h-[60px] py-2.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-[15px] text-ink">{label}</div>
                      <div className="text-xs text-ink-muted">{hint}</div>
                    </div>
                    <div className="shrink-0 tabular-nums whitespace-nowrap">
                      <span className="text-[15px] font-medium text-ink">{settings[key].toLocaleString('en-US')}</span>{' '}
                      <span className="text-xs text-ink-muted">{unit}</span>
                    </div>
                  </div>
                ))}
              </Card>
              <p className="mt-2 px-0.5 text-xs text-ink-muted">{managedByCoach ?? 'Your coach sets these.'}</p>
            </section>
          ) : (
          <>
          {/* Settings Form */}
          <div className="space-y-4">
            {fields.map(({ key, label, unit, hint }) => (
              <Input
                key={key}
                id={key}
                type="number"
                inputMode="numeric"
                label={label}
                unit={unit}
                hint={hint}
                error={fieldErrors[key]}
                value={form[key]}
                onChange={(e) => updateField(key, e.target.value)}
                disabled={saving}
              />
            ))}
            {managedByCoach && <p className="text-xs text-ink-muted">{managedByCoach}</p>}
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-4">
            <Button className="flex-1" onClick={handleSave} disabled={saving}>
              {saved ? (
                <>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                  Saved
                </>
              ) : saving ? (
                'Saving…'
              ) : (
                'Save'
              )}
            </Button>
            <Button variant="text" className="px-2" onClick={() => router.back()} disabled={saving}>
              Cancel
            </Button>
          </div>
          </>
          )}

          {/* Sign out, at the foot of Settings */}
          <div className="pt-3 border-t border-line-divider">
            <Button variant="text" className="text-ink-soft" onClick={() => signOut()} disabled={saving}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
