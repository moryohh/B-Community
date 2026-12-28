import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Save, Search, ShieldCheck, UserCog } from 'lucide-react';
import { getStoredAuthToken } from '../api';

type Usage = { daily: number; monthly: number; ministry: number };
type UserRow = { id: string; email?: string; name?: string; usage: Usage; entitlement: any };
type LimitKey = 'daily_limit' | 'monthly_limit' | 'ministry_limit' | 'room_hourly_limit';
const OPTIONS = [-1, 1, 4, 10] as const;

async function adminRequest(path: string, options?: RequestInit) {
  const response = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getStoredAuthToken()}`,
      ...(options?.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'فشل تنفيذ الطلب');
  return body;
}

function label(value: number) {
  return value === -1 ? 'مفتوح' : String(value);
}

export const PLANS = [
  { id: 'free', name: 'خطة مجانية', multiplier: 5 },
  { id: 'free_expanded', name: 'خطة مجانية موسعة', multiplier: 10 },
  { id: 'paid', name: 'خطة مدفوعة', multiplier: 25 },
  { id: 'golden', name: 'خطة ذهبية', multiplier: 50 },
] as const;
function planMultiplier(plan?: string) {
  return PLANS.find((item) => item.id === plan)?.multiplier || 5;
}
function planLabel(value: number, multiplier: number) {
  return value === -1 ? 'مفتوح' : String(value * multiplier);
}
function effective(value: number, plan?: string) {
  if (value === -1) return '∞';
  return String(value * planMultiplier(plan));
}

export function ExamQuotaManagement() {
  const [data, setData] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setMessage('');
    try {
      setData(await adminRequest(`/api/v1/community/admin/exam-quotas?search=${encodeURIComponent(search)}`));
    } catch (error: any) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => { void load(); }, []);

  const saveSettings = async () => {
    setSaving(true); setMessage('');
    try {
      const result = await adminRequest('/api/v1/community/admin/exam-quotas/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          daily_limit: data.settings.daily_limit,
          monthly_limit: data.settings.monthly_limit,
          ministry_limit: data.settings.ministry_limit,
          room_hourly_limit: data.settings.room_hourly_limit,
          default_plan: data.settings.default_plan || 'free_expanded',
        }),
      });
      setData((current: any) => ({ ...current, settings: result.settings }));
      setMessage('تم حفظ الحدود في A. سيطبقها A مباشرة دون رجوع الطلاب إلى B.');
    } catch (error: any) {
      setMessage(error.message);
    } finally {
      setSaving(false);
    }
  };

  const saveUser = async (user: UserRow) => {
    try {
      const entitlement = {
        plan: user.entitlement?.plan || data.settings.default_plan || 'free_expanded',
        status: user.entitlement?.status || 'active',
        valid_until: user.entitlement?.valid_until || null,
      };
      const result = await adminRequest(`/api/v1/community/admin/exam-quotas/accounts/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify(entitlement),
      });
      setData((current: any) => ({
        ...current,
        users: current.users.map((row: UserRow) => row.id === user.id ? { ...row, entitlement: result.entitlement } : row),
      }));
      setMessage(`تم تحديث فئة حساب ${user.email || user.name}.`);
    } catch (error: any) {
      setMessage(error.message);
    }
  };

  const editUser = (id: string, field: string, value: any) => setData((current: any) => ({
    ...current,
    users: current.users.map((row: UserRow) => row.id === id
      ? { ...row, entitlement: { plan: data.settings.default_plan || 'free_expanded', status: 'active', ...(row.entitlement || {}), [field]: value } }
      : row),
  }));

  const cards = useMemo(() => data ? [
    { key: 'daily_limit' as LimitKey, title: 'الامتحانات اليومية', note: 'لكل يوم' },
    { key: 'monthly_limit' as LimitKey, title: 'الامتحانات الشهرية', note: 'عداد مستقل' },
    { key: 'ministry_limit' as LimitKey, title: 'الامتحانات الوزارية', note: 'عداد مستقل' },
    { key: 'room_hourly_limit' as LimitKey, title: 'إنشاء الغرف', note: 'لكل ساعة' },
  ] : [], [data]);

  if (!data) return (
    <div className="rounded-2xl border bg-white p-8 text-center">
      <RefreshCw className={`mx-auto mb-3 ${loading ? 'animate-spin' : ''}`} />
      {message || 'جارٍ تحميل إدارة الحدود...'}
    </div>
  );

  return <div className="space-y-5" dir="rtl">
    <section className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
      <div className="mb-2 flex items-center gap-2">
        <ShieldCheck className="text-emerald-600" />
        <h2 className="font-black">خطط الموارد في موقع A</h2>
      </div>
      <p className="mb-5 text-sm text-slate-600">
        الحصة مضروبة ×5 للكل ومثبتة: المجانية ×5، المجانية الموسعة ×10 وهي الحالية المعتمدة، المدفوعة ×25، الذهبية ×50، و«مفتوح» يبقى مفتوحاً. التحقق والمنع يتمان داخل A.
      </p>
      <label className="mb-4 block text-sm font-black">الخطة الحالية المعتمدة
        <select value={data.settings.default_plan || 'free_expanded'} onChange={(e) => setData({ ...data, settings: { ...data.settings, default_plan: e.target.value } })} className="mt-2 w-full rounded-xl border p-3">
          {PLANS.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} ×{plan.multiplier}</option>)}
        </select>
      </label>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => {
          const value = Number(data.settings[card.key]);
          return <article key={card.key} className="rounded-2xl border border-slate-200 p-4">
            <div className="mb-3">
              <h3 className="font-black text-slate-900">{card.title}</h3>
              <p className="text-xs text-slate-500">{card.note}</p>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {OPTIONS.map((option) => <button
                key={option}
                type="button"
                onClick={() => setData({ ...data, settings: { ...data.settings, [card.key]: option } })}
                className={`rounded-lg border px-2 py-2 text-sm font-bold transition ${value === option
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'}`}
              >{label(option)}</button>)}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-center text-xs font-bold">
              {PLANS.map((plan) => <div key={plan.id} className="rounded-lg bg-slate-100 p-2">{plan.name} ×{plan.multiplier}: {planLabel(value, plan.multiplier)}</div>)}
            </div>
          </article>;
        })}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">إعادة عدادات الامتحانات عند منتصف الليل بتوقيت {data.settings.timezone}.</p>
        <button disabled={saving} onClick={saveSettings} className="flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 font-black text-white disabled:opacity-60">
          <Save size={18}/>{saving ? 'جارٍ الحفظ...' : 'حفظ وتطبيق في A'}
        </button>
      </div>
    </section>

    <section className="rounded-2xl border bg-slate-50 p-4">
      <div className="mb-3 flex items-center gap-2"><UserCog size={18}/><h3 className="font-black">تحديد فئة الحساب</h3></div>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute right-3 top-3 text-slate-400" size={18}/>
          <input value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === 'Enter' && load()}
            placeholder="ابحث بالبريد أو الاسم" className="w-full rounded-xl border bg-white py-3 pl-3 pr-10"/>
        </div>
        <button onClick={load} className="rounded-xl bg-slate-900 px-5 font-bold text-white">بحث</button>
      </div>
    </section>

    {message && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-800">{message}</div>}

    <div className="space-y-3">{data.users.map((user: UserRow) => {
      const ent = user.entitlement || {};
      const plan = ent.plan || data.settings.default_plan || 'free_expanded';
      return <article key={user.id} className="rounded-2xl border bg-white p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-black">{user.name || 'مستخدم'}</div>
            <div className="text-xs text-slate-500">{user.email}</div>
          </div>
          <div className="flex flex-wrap gap-2 text-xs font-bold">
            <span className="rounded-lg bg-sky-50 px-2 py-1 text-sky-700">يومي {user.usage.daily}/{effective(data.settings.daily_limit, plan)}</span>
            <span className="rounded-lg bg-violet-50 px-2 py-1 text-violet-700">شهري {user.usage.monthly}/{effective(data.settings.monthly_limit, plan)}</span>
            <span className="rounded-lg bg-rose-50 px-2 py-1 text-rose-700">وزاري {user.usage.ministry}/{effective(data.settings.ministry_limit, plan)}</span>
            <span className="rounded-lg bg-emerald-50 px-2 py-1 text-emerald-700">غرف/ساعة {effective(data.settings.room_hourly_limit, plan)}</span>
          </div>
        </div>
        <div className="grid gap-2 md:grid-cols-3">
          <select value={ent.plan || data.settings.default_plan || 'free_expanded'} onChange={e => editUser(user.id, 'plan', e.target.value)} className="rounded-lg border p-2">
            {PLANS.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} ×{plan.multiplier}</option>)}
          </select>
          <select value={ent.status || 'active'} onChange={e => editUser(user.id, 'status', e.target.value)} className="rounded-lg border p-2">
            <option value="active">نشط</option>
            <option value="exam_blocked">حظر الامتحانات</option>
            <option value="blocked">حظر كامل</option>
          </select>
          <button onClick={() => saveUser(user)} className="flex items-center justify-center gap-2 rounded-lg bg-slate-900 p-2 font-bold text-white">
            <Save size={16}/>حفظ الفئة
          </button>
        </div>
      </article>;
    })}</div>
  </div>;
}
