import { Response } from 'express';
import { AuthenticatedRequest, getAdminAClient } from './communityAuth';

const PRESET_LIMITS = new Set([-1, 1, 4, 10]);
const PLANS = new Set(['free', 'free_expanded', 'paid', 'golden', 'custom']);

function dbOr503(res: Response) {
  const db = getAdminAClient();
  if (!db) res.status(503).json({ error: 'اتصال الإدارة الآمن بقاعدة A غير مهيأ على الخادم.' });
  return db;
}

function validPreset(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && PRESET_LIMITS.has(parsed) ? parsed : null;
}

function optionalOverride(value: unknown): number | null {
  if (value === null || value === '' || typeof value === 'undefined') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= -1 && parsed <= 1000 ? parsed : null;
}

export async function getExamQuotaDashboard(req: AuthenticatedRequest, res: Response) {
  const db = dbOr503(res); if (!db) return;
  const query = String(req.query.search || '').trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page) || 1);
  const perPage = 30;
  const [{ data: settings, error: settingsError }, usersResult] = await Promise.all([
    db.from('exam_quota_settings')
      .select('id,daily_limit,monthly_limit,ministry_limit,room_hourly_limit,paid_multiplier,default_plan,timezone,updated_at')
      .eq('id', 1).single(),
    db.auth.admin.listUsers({ page, perPage }),
  ]);
  if (settingsError || usersResult.error) return res.status(500).json({ error: settingsError?.message || usersResult.error?.message });

  const authUsers: any[] = (usersResult.data?.users || []) as any[];
  const users = authUsers.filter((user: any) => {
    if (!query) return true;
    const name = String(user.user_metadata?.full_name || user.user_metadata?.name || '').toLowerCase();
    return user.id.toLowerCase().includes(query) || String(user.email || '').toLowerCase().includes(query) || name.includes(query);
  });
  const ids = users.map((user) => user.id);
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: settings.timezone || 'Asia/Baghdad', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const [{ data: entitlements }, { data: attempts }] = await Promise.all([
    ids.length ? db.from('account_exam_entitlements').select('*').in('user_id', ids) : Promise.resolve({ data: [] as any[] }),
    ids.length ? db.from('exam_attempts').select('user_id,exam_kind').in('user_id', ids).eq('usage_date', date) : Promise.resolve({ data: [] as any[] }),
  ]);
  const entitlementMap = new Map((entitlements || []).map((row: any) => [row.user_id, row]));
  const usage = new Map<string, { daily: number; monthly: number; ministry: number }>();
  for (const row of attempts || []) {
    const current = usage.get(row.user_id) || { daily: 0, monthly: 0, ministry: 0 };
    if (row.exam_kind === 'daily') current.daily += 1;
    if (row.exam_kind === 'monthly') current.monthly += 1;
    if (row.exam_kind === 'ministry') current.ministry += 1;
    usage.set(row.user_id, current);
  }
  return res.json({
    settings, date, page,
    users: users.map((user) => ({
      id: user.id,
      email: user.email,
      name: user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0],
      entitlement: entitlementMap.get(user.id) || null,
      usage: usage.get(user.id) || { daily: 0, monthly: 0, ministry: 0 },
    })),
  });
}

export async function updateExamQuotaSettings(req: AuthenticatedRequest, res: Response) {
  const db = dbOr503(res); if (!db) return;
  const daily = validPreset(req.body.daily_limit);
  const monthly = validPreset(req.body.monthly_limit);
  const ministry = validPreset(req.body.ministry_limit);
  const roomHourly = validPreset(req.body.room_hourly_limit);
  if ([daily, monthly, ministry, roomHourly].some((value) => value === null)) {
    return res.status(400).json({ error: 'الخيارات المسموحة فقط: 1 أو 4 أو 10 أو مفتوح.' });
  }
  const update = {
    daily_limit: daily,
    monthly_limit: monthly,
    ministry_limit: ministry,
    room_hourly_limit: roomHourly,
    paid_multiplier: 25,
    default_plan: ['free','free_expanded','paid','golden'].includes(req.body.default_plan) ? req.body.default_plan : 'free_expanded',
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await db.from('exam_quota_settings').update(update).eq('id', 1)
    .select('id,daily_limit,monthly_limit,ministry_limit,room_hourly_limit,paid_multiplier,default_plan,timezone,updated_at').single();
  if (error) return res.status(500).json({ error: error.message });
  await db.from('exam_quota_audit_log').insert({
    admin_user_id: req.user?.id,
    action: 'update_plan_limits',
    details: update,
  });
  return res.json({ settings: data });
}

export async function updateAccountExamEntitlement(req: AuthenticatedRequest, res: Response) {
  const db = dbOr503(res); if (!db) return;
  const userId = String(req.params.userId || '');
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return res.status(400).json({ error: 'معرّف الحساب غير صالح.' });
  const body = req.body || {};
  const { data: existing } = await db.from('account_exam_entitlements').select('*').eq('user_id', userId).maybeSingle();
  const row = {
    user_id: userId,
    plan: PLANS.has(body.plan) ? body.plan : 'free_expanded',
    status: ['active', 'exam_blocked', 'blocked'].includes(body.status) ? body.status : 'active',
    unlimited_exams: body.unlimited_exams === undefined ? Boolean(existing?.unlimited_exams) : Boolean(body.unlimited_exams),
    daily_limit_override: body.daily_limit_override === undefined ? (existing?.daily_limit_override ?? null) : optionalOverride(body.daily_limit_override),
    monthly_limit_override: body.monthly_limit_override === undefined ? (existing?.monthly_limit_override ?? null) : optionalOverride(body.monthly_limit_override),
    ministry_limit_override: body.ministry_limit_override === undefined ? (existing?.ministry_limit_override ?? null) : optionalOverride(body.ministry_limit_override),
    room_hourly_limit_override: body.room_hourly_limit_override === undefined ? (existing?.room_hourly_limit_override ?? null) : optionalOverride(body.room_hourly_limit_override),
    monthly_ministry_limit_override: existing?.monthly_ministry_limit_override ?? null,
    valid_until: body.valid_until || null,
    notes: body.notes === undefined ? (existing?.notes ?? null) : (String(body.notes || '').slice(0, 1000) || null),
    updated_at: new Date().toISOString(),
    updated_by: req.user?.id,
  };
  const { data, error } = await db.from('account_exam_entitlements').upsert(row).select().single();
  if (error) return res.status(500).json({ error: error.message });
  await db.from('exam_quota_audit_log').insert({
    admin_user_id: req.user?.id,
    target_user_id: userId,
    action: 'update_account_entitlement',
    details: { plan: row.plan, status: row.status, valid_until: row.valid_until },
  });
  return res.json({ entitlement: data });
}
