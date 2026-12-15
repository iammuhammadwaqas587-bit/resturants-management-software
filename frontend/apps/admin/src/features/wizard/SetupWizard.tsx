import React, { useState } from 'react';
import { apiRequest } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import type {
  InstallationInfo,
  OpeningHourEntry,
  Restaurant,
  SetupWizardPayload,
  StaffUser,
} from '@frontend/packages/types/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Select } from '@frontend/packages/ui/index';
import { Building2, Check, ChevronLeft, ChevronRight, ShieldCheck, Store, UtensilsCrossed, Wifi } from 'lucide-react';

const DEFAULT_HOURS: OpeningHourEntry[] = [
  { day: 'Monday', open: '09:00', close: '22:00', closed: false },
  { day: 'Tuesday', open: '09:00', close: '22:00', closed: false },
  { day: 'Wednesday', open: '09:00', close: '22:00', closed: false },
  { day: 'Thursday', open: '09:00', close: '22:00', closed: false },
  { day: 'Friday', open: '09:00', close: '23:00', closed: false },
  { day: 'Saturday', open: '10:00', close: '23:00', closed: false },
  { day: 'Sunday', open: '10:00', close: '21:00', closed: false },
];

const STEPS = [
  { id: 1, label: 'Restaurant Profile', icon: Store },
  { id: 2, label: 'Tax & Hours', icon: Building2 },
  { id: 3, label: 'Branch, Tables & Kitchen', icon: UtensilsCrossed },
  { id: 4, label: 'WiFi, Printer & Backups', icon: Wifi },
  { id: 5, label: 'Owner Account', icon: ShieldCheck },
];

export function SetupWizard() {
  const { completeWizardSession } = useAuth();
  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState<SetupWizardPayload>({
    restaurant: {
      name: '',
      logo_data_url: null,
      address_line_1: '',
      city: '',
      country_code: 'US',
      phone: '',
      email: '',
      currency_code: 'USD',
      currency_symbol: '$',
      timezone: 'America/New_York',
      default_tax_rate: 8.5,
      tax_inclusive: false,
      service_charge_rate: 0,
    },
    branch: {
      name: 'Main Branch',
      code: 'MAIN',
      floors: [{ name: 'Main Dining', table_count: 10 }],
    },
    kitchen_stations: ['Main Kitchen', 'Grill', 'Drinks', 'Dessert'],
    wifi: {
      ssid: '',
      password: '',
    },
    settings: {
      receipt_header: '',
      receipt_footer: 'Thank you for dining with us.',
      printer_connection_type: 'lan',
      printer_address: '',
      auto_backup_enabled: true,
      backup_frequency: 'daily',
      cloud_sync_enabled: false,
      opening_hours: DEFAULT_HOURS,
    },
    owner: {
      name: '',
      email: '',
      password: '',
      pin: '',
    },
  });

  const [stationInput, setStationInput] = useState('Main Kitchen, Grill, Drinks, Dessert');

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500_000) {
      setError('Logo image must be under 500 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({
          ...prev,
          restaurant: { ...prev.restaurant, logo_data_url: reader.result as string },
        }));
      }
    };
    reader.readAsDataURL(file);
  };

  const validateCurrentStep = (): boolean => {
    setError(null);
    if (step === 1) {
      if (!form.restaurant.name.trim() || !form.restaurant.address_line_1.trim() || !form.restaurant.city.trim() || !form.restaurant.phone.trim()) {
        setError('Please complete restaurant name, street address, city, and phone number.');
        return false;
      }
    }
    if (step === 3) {
      if (!form.branch.name.trim() || !form.branch.code.trim()) {
        setError('Primary branch name and code are required.');
        return false;
      }
    }
    if (step === 5) {
      if (!form.owner.name.trim() || !form.owner.email.trim()) {
        setError('Owner full name and email address are required.');
        return false;
      }
      if (form.owner.password.length < 8) {
        setError('Owner password must be at least 8 characters.');
        return false;
      }
      if (!/^\d{4,8}$/.test(form.owner.pin)) {
        setError('Owner POS PIN must be 4 to 8 digits.');
        return false;
      }
    }
    return true;
  };

  const handleNext = () => {
    if (validateCurrentStep()) {
      setStep((s) => Math.min(5, s + 1));
    }
  };

  const handleSkipToOwner = () => {
    if (validateCurrentStep()) {
      setStep(5);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateCurrentStep()) return;

    setSubmitting(true);
    setError(null);
    try {
      const stations = stationInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const payload: SetupWizardPayload = {
        ...form,
        kitchen_stations: stations.length > 0 ? stations : ['Main Kitchen'],
        settings: {
          ...form.settings,
          receipt_header: form.settings.receipt_header || form.restaurant.name,
        },
      };

      const res = await apiRequest<{
        token: string;
        user: StaffUser;
        restaurant: Restaurant;
        installation: InstallationInfo;
      }>('/api/v1/auth/setup-wizard/bootstrap', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      completeWizardSession(res.token, res.user, res.restaurant, res.installation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize restaurant installation.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 py-10 px-4">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
          <div>
            <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
              First-Run Local Server Installation
            </p>
            <h1 className="text-2xl font-bold tracking-tight mt-1">
              Smart Restaurant OS Setup
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              Configure your independent restaurant database, primary branch, and owner credentials.
            </p>
          </div>
          <div className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
            Step {step} of {STEPS.length}
          </div>
        </div>

        <nav aria-label="Setup steps" className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {STEPS.map((s) => {
            const Icon = s.icon;
            const active = s.id === step;
            const completed = s.id < step;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  if (s.id < step) setStep(s.id);
                }}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-left text-xs font-medium transition-colors ${
                  active
                    ? 'border-slate-900 dark:border-slate-100 bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                    : completed
                    ? 'border-teal-200 dark:border-teal-900 bg-teal-50/50 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 cursor-pointer'
                    : 'border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40 text-slate-400'
                }`}
              >
                {completed ? <Check className="h-3.5 w-3.5 shrink-0" /> : <Icon className="h-3.5 w-3.5 shrink-0" />}
                <span className="truncate">{s.label}</span>
              </button>
            );
          })}
        </nav>

        <Card>
          <form onSubmit={handleSubmit}>
            <CardHeader className="border-b border-slate-100 dark:border-slate-800">
              <CardTitle>{STEPS[step - 1].label}</CardTitle>
            </CardHeader>
            <CardContent className="pt-6 space-y-5">
              {error && (
                <div role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              {step === 1 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-2">
                    <Label htmlFor="r-name">Restaurant Name *</Label>
                    <Input
                      id="r-name"
                      placeholder="e.g. Harbor Street Kitchen"
                      value={form.restaurant.name}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, restaurant: { ...p.restaurant, name: e.target.value } }))
                      }
                    />
                  </div>
                  <div className="md:col-span-2">
                    <Label htmlFor="r-addr">Street Address *</Label>
                    <Input
                      id="r-addr"
                      placeholder="420 Market Street"
                      value={form.restaurant.address_line_1}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, restaurant: { ...p.restaurant, address_line_1: e.target.value } }))
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="r-city">City *</Label>
                    <Input
                      id="r-city"
                      placeholder="Seattle"
                      value={form.restaurant.city}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, restaurant: { ...p.restaurant, city: e.target.value } }))
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="r-country">Country Code (ISO 2-letter)</Label>
                    <Input
                      id="r-country"
                      maxLength={2}
                      value={form.restaurant.country_code}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          restaurant: { ...p.restaurant, country_code: e.target.value.toUpperCase() },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="r-phone">Contact Phone *</Label>
                    <Input
                      id="r-phone"
                      placeholder="+1 206 555 0140"
                      value={form.restaurant.phone}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, restaurant: { ...p.restaurant, phone: e.target.value } }))
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="r-email">Restaurant Contact Email</Label>
                    <Input
                      id="r-email"
                      type="email"
                      placeholder="hello@harborkitchen.com"
                      value={form.restaurant.email}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, restaurant: { ...p.restaurant, email: e.target.value } }))
                      }
                    />
                  </div>
                  <div className="md:col-span-2">
                    <Label htmlFor="r-logo">Restaurant Logo (Optional, max 500 KB)</Label>
                    <Input id="r-logo" type="file" accept="image/png,image/jpeg,image/webp" onChange={handleLogoUpload} />
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <Label htmlFor="r-curr">Currency</Label>
                      <Select
                        id="r-curr"
                        value={form.restaurant.currency_code}
                        onChange={(e) => {
                          const symbols: Record<string, string> = {
                            USD: '$',
                            EUR: '€',
                            GBP: '£',
                            CAD: 'CA$',
                            AUD: 'A$',
                            AED: 'AED',
                          };
                          const code = e.target.value;
                          setForm((p) => ({
                            ...p,
                            restaurant: {
                              ...p.restaurant,
                              currency_code: code,
                              currency_symbol: symbols[code] ?? '$',
                            },
                          }));
                        }}
                      >
                        <option value="USD">USD ($)</option>
                        <option value="EUR">EUR (€)</option>
                        <option value="GBP">GBP (£)</option>
                        <option value="CAD">CAD (CA$)</option>
                        <option value="AUD">AUD (A$)</option>
                        <option value="AED">AED</option>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="r-tz">Restaurant Time Zone</Label>
                      <Select
                        id="r-tz"
                        value={form.restaurant.timezone}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, restaurant: { ...p.restaurant, timezone: e.target.value } }))
                        }
                      >
                        <option value="America/New_York">America/New_York</option>
                        <option value="America/Chicago">America/Chicago</option>
                        <option value="America/Los_Angeles">America/Los_Angeles</option>
                        <option value="Europe/London">Europe/London</option>
                        <option value="Europe/Berlin">Europe/Berlin</option>
                        <option value="Asia/Dubai">Asia/Dubai</option>
                        <option value="Asia/Singapore">Asia/Singapore</option>
                        <option value="UTC">UTC</option>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="r-tax">Default Tax Rate (%)</Label>
                      <Input
                        id="r-tax"
                        type="number"
                        step="0.01"
                        min="0"
                        max="100"
                        className="tabular-nums"
                        value={form.restaurant.default_tax_rate}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            restaurant: { ...p.restaurant, default_tax_rate: Number(e.target.value) },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="r-svc">Service Charge (%)</Label>
                      <Input
                        id="r-svc"
                        type="number"
                        step="0.01"
                        min="0"
                        max="100"
                        className="tabular-nums"
                        value={form.restaurant.service_charge_rate}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            restaurant: { ...p.restaurant, service_charge_rate: Number(e.target.value) },
                          }))
                        }
                      />
                    </div>
                    <div className="md:col-span-2 flex items-end pb-2">
                      <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.restaurant.tax_inclusive}
                          onChange={(e) =>
                            setForm((p) => ({
                              ...p,
                              restaurant: { ...p.restaurant, tax_inclusive: e.target.checked },
                            }))
                          }
                          className="h-4 w-4 rounded border-slate-300"
                        />
                        <span>Menu prices are tax-inclusive</span>
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor="b-name">Primary Branch Name *</Label>
                      <Input
                        id="b-name"
                        value={form.branch.name}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, branch: { ...p.branch, name: e.target.value } }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="b-code">Branch Code *</Label>
                      <Input
                        id="b-code"
                        value={form.branch.code}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            branch: { ...p.branch, code: e.target.value.toUpperCase() },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="f-name">Initial Dining Floor Name</Label>
                      <Input
                        id="f-name"
                        value={form.branch.floors[0]?.name ?? 'Main Dining'}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            branch: {
                              ...p.branch,
                              floors: [{ name: e.target.value, table_count: p.branch.floors[0]?.table_count ?? 8 }],
                            },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="f-tables">Initial Tables (QR tokens generated automatically)</Label>
                      <Input
                        id="f-tables"
                        type="number"
                        min="0"
                        max="100"
                        className="tabular-nums"
                        value={form.branch.floors[0]?.table_count ?? 8}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            branch: {
                              ...p.branch,
                              floors: [
                                {
                                  name: p.branch.floors[0]?.name ?? 'Main Dining',
                                  table_count: Number(e.target.value),
                                },
                              ],
                            },
                          }))
                        }
                      />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="k-stations">Kitchen Stations (comma-separated)</Label>
                    <Input
                      id="k-stations"
                      value={stationInput}
                      onChange={(e) => setStationInput(e.target.value)}
                      placeholder="Main Kitchen, Grill, Pizza, Drinks, Dessert"
                    />
                  </div>
                </div>
              )}

              {step === 4 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="w-ssid">Guest WiFi Network Name (SSID)</Label>
                    <Input
                      id="w-ssid"
                      placeholder="HarborGuestWiFi"
                      value={form.wifi.ssid}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, wifi: { ...p.wifi, ssid: e.target.value } }))
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="w-pass">Guest WiFi Password</Label>
                    <Input
                      id="w-pass"
                      type="password"
                      placeholder="Shown on QR welcome screen"
                      value={form.wifi.password}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, wifi: { ...p.wifi, password: e.target.value } }))
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="p-type">Primary Receipt Printer</Label>
                    <Select
                      id="p-type"
                      value={form.settings.printer_connection_type}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          settings: {
                            ...p.settings,
                            printer_connection_type: e.target.value as 'lan' | 'usb' | 'none',
                          },
                        }))
                      }
                    >
                      <option value="lan">LAN Thermal Printer (ESC/POS)</option>
                      <option value="usb">USB Local Printer</option>
                      <option value="none">Configure Later</option>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="p-addr">Printer LAN IP / Queue</Label>
                    <Input
                      id="p-addr"
                      placeholder="192.168.1.50:9100"
                      value={form.settings.printer_address}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          settings: { ...p.settings, printer_address: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="b-freq">Local Backup Frequency</Label>
                    <Select
                      id="b-freq"
                      value={form.settings.backup_frequency}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          settings: {
                            ...p.settings,
                            backup_frequency: e.target.value as 'hourly' | 'daily' | 'weekly',
                          },
                        }))
                      }
                    >
                      <option value="daily">Daily Encrypted Backup</option>
                      <option value="hourly">Hourly Encrypted Backup</option>
                      <option value="weekly">Weekly Encrypted Backup</option>
                    </Select>
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.settings.cloud_sync_enabled}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            settings: { ...p.settings, cloud_sync_enabled: e.target.checked },
                          }))
                        }
                        className="h-4 w-4 rounded border-slate-300"
                      />
                      <span>Enable asynchronous cloud sync when internet is available</span>
                    </label>
                  </div>
                </div>
              )}

              {step === 5 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="o-name">Owner Full Name *</Label>
                    <Input
                      id="o-name"
                      placeholder="Elena Vance"
                      value={form.owner.name}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, owner: { ...p.owner, name: e.target.value } }))
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="o-email">Owner Sign-In Email *</Label>
                    <Input
                      id="o-email"
                      type="email"
                      placeholder="owner@restaurant.local"
                      value={form.owner.email}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, owner: { ...p.owner, email: e.target.value } }))
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="o-pass">Owner Password (min 8 chars) *</Label>
                    <Input
                      id="o-pass"
                      type="password"
                      value={form.owner.password}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, owner: { ...p.owner, password: e.target.value } }))
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="o-pin">Quick POS PIN (4–8 digits) *</Label>
                    <Input
                      id="o-pin"
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      placeholder="4821"
                      className="tabular-nums"
                      value={form.owner.pin}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          owner: { ...p.owner, pin: e.target.value.replace(/\D/g, '') },
                        }))
                      }
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  {step > 1 && (
                    <Button variant="outline" onClick={() => setStep((s) => s - 1)}>
                      <ChevronLeft className="h-4 w-4" />
                      Back
                    </Button>
                  )}
                  {step >= 2 && step < 5 && (
                    <Button variant="ghost" onClick={handleSkipToOwner}>
                      Skip Optional Steps
                    </Button>
                  )}
                </div>

                {step < 5 ? (
                  <Button variant="primary" onClick={handleNext}>
                    Continue
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                ) : (
                  <Button type="submit" variant="secondary" disabled={submitting}>
                    {submitting ? 'Initializing Local Server...' : 'Initialize Restaurant Installation'}
                  </Button>
                )}
              </div>
            </CardContent>
          </form>
        </Card>
      </div>
    </div>
  );
}
