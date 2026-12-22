import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { EXAM_BLUEPRINT } from './src/data/blueprint.ts';

// 以实际执行的脚本路径推导运行目录（esbuild CJS 打包与 tsx/ESM 开发形态均适用）
const MODULE_DIR = path.dirname(path.resolve(process.argv[1] ?? '.'));

// 运行时端口：云平台通过 PORT 环境变量注入，本地开发默认 3000
const PORT = Number(process.env.PORT) || 8000;

/* ==================== 用户与成绩存储（Postgres / Neon） ====================
 * 账号与会话、成绩记录强制走数据库存储，未配置 DATABASE_URL 时服务拒绝启动，
 * 杜绝任何"本地临时账号"产生（历史文件存储兜底已移除）。
 */

const MAX_RECORDS_PER_USER = 30;
/** 会话令牌有效期（天），超期后鉴权自动失效并清理 */
const SESSION_TTL_DAYS = 30;

/** 登录/注册接口滑动窗口限流：单 IP 每 5 分钟最多 30 次 */
const AUTH_RATE_WINDOW_MS = 5 * 60 * 1000;
const AUTH_RATE_MAX_ATTEMPTS = 30;
const authRateMap = new Map<string, number[]>();

function isAuthRateLimited(req: express.Request): boolean {
  const forwarded = req.headers['x-forwarded-for'];
  const rawIp = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0]
      : req.socket.remoteAddress || 'unknown';
  const key = rawIp.trim() || 'unknown';
  const now = Date.now();
  const cutoff = now - AUTH_RATE_WINDOW_MS;
  const recent = (authRateMap.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= AUTH_RATE_MAX_ATTEMPTS) {
    authRateMap.set(key, recent);
    return true;
  }
  recent.push(now);
  authRateMap.set(key, recent);
  if (authRateMap.size > 2000) {
    for (const [ip, list] of authRateMap) {
      if (list.every((ts) => ts <= cutoff)) authRateMap.delete(ip);
    }
  }
  return false;
}

/** 常量时间令牌比对，防范时序攻击 */
function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

interface UserEntry {
  username: string;
  salt: string;
  hash: string;
  createdAt: string;
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password: string, entry: UserEntry): boolean {
  const candidate = Buffer.from(hashPassword(password, entry.salt), 'hex');
  const actual = Buffer.from(entry.hash, 'hex');
  return candidate.length === actual.length && crypto.timingSafeEqual(candidate, actual);
}

const USERNAME_RE = /^[\u4e00-\u9fa5a-zA-Z0-9_]{2,20}$/;

/** 考试类别：普测（当前主推）、单招专项训练、法律实务专项训练（题库按类别隔离） */
const QUESTION_CATEGORIES = ['普测', '单招专项训练', '法律实务专项训练'];

/** 新建会话令牌 */
function createToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/* ---------- 统一存储接口 ---------- */

interface AuthSuccess {
  ok: true;
  token: string;
  username: string;
}

interface AuthFailure {
  ok: false;
  message: string;
}

interface Storage {
  register(username: string, password: string): Promise<AuthSuccess | AuthFailure>;
  login(username: string, password: string): Promise<AuthSuccess | AuthFailure>;
  logout(token: string): Promise<void>;
  authenticate(token: string): Promise<string | null>;
  getRecords(username: string, limit?: number): Promise<unknown[]>;
  /** 保存单条成绩；不返回记录列表（响应体过大曾触发网关 504） */
  saveRecord(username: string, record: unknown): Promise<void>;
  deleteRecord(username: string, recordId: string): Promise<void>;
  /** 查询资格详情：examAllowed 为总资格，puceAllowed/lawAllowed 分别叠加普测/法律类别限制 */
  getEligibilityDetail(username: string): Promise<{
    examAllowed: boolean;
    puceAllowed: boolean;
    lawAllowed: boolean;
  }>;
  /** 原子更新考试资格；返回是否命中用户（false = 用户不存在） */
  setEligibility(usernameLower: string, allowed: boolean, note: string | null): Promise<boolean>;
  /** 考试心跳：UPSERT"考试中"状态（开考后轮询调用，保留首次开始时间） */
  touchExamAttempt(usernameLower: string, username: string): Promise<void>;
  /** 结束"考试中"状态（交卷成功后清除） */
  endExamAttempt(usernameLower: string): Promise<void>;
}

/* ---------- Postgres 实现（Neon） ---------- */

const PG_CONNECTION_STRING = process.env.DATABASE_URL;
if (!PG_CONNECTION_STRING) {
  // 强制数据库存储：未配置连接串时直接拒绝启动，避免产生无法持久化的临时账号
  console.error('缺少 DATABASE_URL 环境变量，账号与成绩存储不可用');
  process.exit(1);
}

// 模块级连接池：题库查询路由与账号存储共用
const pool = new Pool({
  connectionString: PG_CONNECTION_STRING,
  // 服务端连接池上限受 FaaS 实例限制，保持小连接数
  max: 5,
  ssl: { rejectUnauthorized: false },
});

let schemaReady: Promise<void> | null = null;
function ensureSchema(): Promise<void> {
    if (!schemaReady) {
      schemaReady = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS exam_users (
        username_lower TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        salt TEXT NOT NULL,
        hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS exam_sessions (
        token TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    // 考试资格状态（迁移脚本见 db/migration-001-exam-eligibility.sql）
    await pool.query(
      'ALTER TABLE exam_users ADD COLUMN IF NOT EXISTS exam_allowed BOOLEAN NOT NULL DEFAULT TRUE'
    );
    await pool.query(
      'ALTER TABLE exam_users ADD COLUMN IF NOT EXISTS exam_revoked_at TIMESTAMPTZ'
    );
    await pool.query('ALTER TABLE exam_users ADD COLUMN IF NOT EXISTS exam_revoke_note TEXT');
    // 类别级答题权限：{"普测":{"allowed":false,"revokedAt":"...","note":"..."}}，缺省视为允许
    await pool.query(
      "ALTER TABLE exam_users ADD COLUMN IF NOT EXISTS category_perms JSONB NOT NULL DEFAULT '{}'::jsonb"
    );
    await pool.query(`
      CREATE TABLE IF NOT EXISTS exam_records (
        username TEXT NOT NULL,
        record_id TEXT NOT NULL,
        data JSONB NOT NULL,
        submitted_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (username, record_id)
      )`);
    await pool.query(
      'CREATE INDEX IF NOT EXISTS exam_records_user_idx ON exam_records (username, submitted_at DESC)'
    );
    // 考试中状态：开考后由前端轮询心跳维持，last_seen_at 超时即视为已离开
    await pool.query(`
      CREATE TABLE IF NOT EXISTS exam_attempts (
        username_lower TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    // 本地题库（710 题，导入脚本见 admin-module/scripts/import-questions.mjs）
    await pool.query(`
      CREATE TABLE IF NOT EXISTS exam_questions (
        id TEXT PRIMARY KEY,
        subject TEXT NOT NULL,
        question_type TEXT NOT NULL,
        score NUMERIC NOT NULL DEFAULT 2,
        stem TEXT NOT NULL,
        options JSONB NOT NULL DEFAULT '[]'::jsonb,
        answer TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        confidence TEXT NOT NULL DEFAULT '高',
        revision INT NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await pool.query(
      'CREATE INDEX IF NOT EXISTS exam_questions_subject_idx ON exam_questions (subject, question_type)'
    );
    // 题目原图（base64 data URL，题库管理编辑时展示）
    await pool.query('ALTER TABLE exam_questions ADD COLUMN IF NOT EXISTS image_data TEXT');
    // 考试类别（普测 / 单招专项训练 / 法律实务专项训练），历史题目默认归入普测
    await pool.query(
      "ALTER TABLE exam_questions ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '普测'"
    );
    // 管理员 ↔ 学生私信：管理后台发送，答题端轮询弹出，学生可回复
    await pool.query(`
      CREATE TABLE IF NOT EXISTS exam_messages (
        id SERIAL PRIMARY KEY,
        username_lower TEXT NOT NULL,
        sender TEXT NOT NULL DEFAULT '管理员',
        content TEXT NOT NULL,
        reply TEXT,
        replied_at TIMESTAMPTZ,
        read_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await pool.query(
      'CREATE INDEX IF NOT EXISTS exam_messages_user_idx ON exam_messages (username_lower, created_at DESC)'
    );
    // 每日法律实务测试表与成绩表（与管理端共库，幂等建表）
    await pool.query(`
      CREATE TABLE IF NOT EXISTS exam_daily_law_tests (
        id TEXT PRIMARY KEY,
        test_date DATE NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status VARCHAR(16) NOT NULL DEFAULT 'active',
        question_count INT NOT NULL DEFAULT 0,
        total_score NUMERIC NOT NULL DEFAULT 0,
        questions JSONB NOT NULL DEFAULT '[]'::jsonb,
        imported_to_bank BOOLEAN NOT NULL DEFAULT false,
        imported_count INT NOT NULL DEFAULT 0,
        archived_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await pool.query(
      'CREATE INDEX IF NOT EXISTS exam_daily_law_tests_date_idx ON exam_daily_law_tests (test_date DESC, created_at DESC)'
    );
    await pool.query(
      'CREATE INDEX IF NOT EXISTS exam_daily_law_tests_status_idx ON exam_daily_law_tests (status)'
    );
    await pool.query(`
      CREATE TABLE IF NOT EXISTS exam_daily_law_submissions (
        id TEXT PRIMARY KEY,
        test_id TEXT NOT NULL REFERENCES exam_daily_law_tests(id) ON DELETE CASCADE,
        username TEXT NOT NULL,
        username_lower TEXT NOT NULL,
        score NUMERIC NOT NULL DEFAULT 0,
        max_score NUMERIC NOT NULL DEFAULT 0,
        correct_count INT NOT NULL DEFAULT 0,
        total_count INT NOT NULL DEFAULT 0,
        used_seconds INT NOT NULL DEFAULT 0,
        answers JSONB NOT NULL DEFAULT '{}'::jsonb,
        submitted_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await pool.query(
      'CREATE INDEX IF NOT EXISTS exam_daily_law_sub_test_idx ON exam_daily_law_submissions (test_id, submitted_at DESC)'
    );
    await pool.query(
      'CREATE INDEX IF NOT EXISTS exam_daily_law_sub_user_idx ON exam_daily_law_submissions (username_lower)'
    );
      })().catch((err) => {
        schemaReady = null;
        throw err;
      });
    }
    return schemaReady;
}

function createPgStorage(): Storage {

  async function loadRecords(username: string, limit = MAX_RECORDS_PER_USER): Promise<unknown[]> {
    const result = await pool.query(
      'SELECT data FROM exam_records WHERE username = $1 ORDER BY submitted_at DESC LIMIT $2',
      [username, limit]
    );
    return result.rows.map((row) => row.data);
  }

  async function issueSession(username: string): Promise<string> {
    const token = createToken();
    await pool.query('INSERT INTO exam_sessions (token, username) VALUES ($1, $2)', [
      token,
      username,
    ]);
    return token;
  }

  return {
    async register(username, password) {
      await ensureSchema();
      const key = username.toLowerCase();
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = hashPassword(password, salt);
      const inserted = await pool.query(
        `INSERT INTO exam_users (username_lower, username, salt, hash)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (username_lower) DO NOTHING`,
        [key, username, salt, hash]
      );
      if (inserted.rowCount === 0) {
        return { ok: false, message: '该用户名已被注册，请直接登录。' };
      }
      const token = await issueSession(username);
      return { ok: true as const, token, username };
    },

    async login(username, password) {
      await ensureSchema();
      const result = await pool.query(
        'SELECT username, salt, hash FROM exam_users WHERE username_lower = $1',
        [username.toLowerCase()]
      );
      if (result.rowCount === 0) {
        return { ok: false, message: '用户名或密码错误。' };
      }
      const row = result.rows[0];
      if (
        !verifyPassword(password, {
          username: row.username,
          salt: row.salt,
          hash: row.hash,
          createdAt: '',
        })
      ) {
        return { ok: false, message: '用户名或密码错误。' };
      }
      const token = await issueSession(row.username);
      return { ok: true as const, token, username: row.username };
    },

    async logout(token) {
      await pool.query('DELETE FROM exam_sessions WHERE token = $1', [token]).catch(() => {});
    },

    async authenticate(token) {
      const result = await pool.query(
        'SELECT username, created_at FROM exam_sessions WHERE token = $1',
        [token]
      );
      if (result.rowCount === 0) return null;
      const row = result.rows[0];
      const createdMs =
        row.created_at instanceof Date ? row.created_at.getTime() : Date.parse(String(row.created_at));
      if (Number.isFinite(createdMs) && Date.now() - createdMs > SESSION_TTL_DAYS * 86_400_000) {
        void pool.query('DELETE FROM exam_sessions WHERE token = $1', [token]).catch(() => {});
        return null;
      }
      return String(row.username);
    },

    getRecords: loadRecords,

    async saveRecord(username, record) {
      const rec = record as { id: string; submittedAt: string };
      await pool.query(
        `INSERT INTO exam_records (username, record_id, data, submitted_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (username, record_id)
         DO UPDATE SET data = EXCLUDED.data, submitted_at = EXCLUDED.submitted_at`,
        [username, rec.id, JSON.stringify(record), rec.submittedAt]
      );
      // 仅保留每个用户最近 N 条成绩
      await pool.query(
        `DELETE FROM exam_records
         WHERE username = $1
           AND record_id NOT IN (
             SELECT record_id FROM exam_records WHERE username = $1
             ORDER BY submitted_at DESC LIMIT $2
           )`,
        [username, MAX_RECORDS_PER_USER]
      );
    },

    async deleteRecord(username, recordId) {
      await pool.query('DELETE FROM exam_records WHERE username = $1 AND record_id = $2', [
        username,
        recordId,
      ]);
    },

    async setEligibility(usernameLower, allowed, note) {
      const result = await pool.query(
        `UPDATE exam_users
         SET exam_allowed = $2,
             exam_revoked_at = CASE WHEN $2 THEN NULL ELSE now() END,
             exam_revoke_note = $3
         WHERE username_lower = $1`,
        [usernameLower, allowed, note]
      );
      return (result.rowCount ?? 0) > 0;
    },

    async getEligibilityDetail(username) {
      const result = await pool.query(
        'SELECT exam_allowed, category_perms FROM exam_users WHERE username_lower = $1',
        [username.toLowerCase()]
      );
      if (result.rowCount === 0) return { examAllowed: true, puceAllowed: true, lawAllowed: true };
      const row = result.rows[0];
      const examAllowed = row.exam_allowed === true;
      const perms = (row.category_perms && typeof row.category_perms === 'object'
        ? row.category_perms
        : {}) as Record<string, { allowed?: boolean }>;
      const puceEntry = perms['普测'];
      const puceAllowed = examAllowed && !(puceEntry && puceEntry.allowed === false);
      const lawEntry = perms['法律实务专项训练'];
      const lawAllowed = examAllowed && !(lawEntry && lawEntry.allowed === false);
      return { examAllowed, puceAllowed, lawAllowed };
    },

    async touchExamAttempt(usernameLower, username) {
      await pool.query(
        `INSERT INTO exam_attempts (username_lower, username, started_at, last_seen_at)
         VALUES ($1, $2, now(), now())
         ON CONFLICT (username_lower) DO UPDATE SET last_seen_at = now(), username = EXCLUDED.username`,
        [usernameLower, username]
      );
    },

    async endExamAttempt(usernameLower) {
      await pool.query('DELETE FROM exam_attempts WHERE username_lower = $1', [usernameLower]);
    },
  };
}

const STORAGE: Storage = createPgStorage();

/* ==================== 本地题库（exam_questions 表） ==================== */

/** 数据库题库行 → 与原云端 API（worker 形状）完全一致的响应对象 */
function mapQuestionRow(row: Record<string, unknown>, examMode: boolean): Record<string, unknown> {
  const options = Array.isArray(row.options)
    ? (row.options as unknown[])
    : (() => {
        try {
          return JSON.parse(String(row.options || '[]'));
        } catch {
          return [];
        }
      })();
  const q: Record<string, unknown> = {
    id: String(row.id),
    subject: String(row.subject),
    questionType: String(row.question_type),
    score: Number(row.score) || 2,
    stem: String(row.stem),
    options,
    confidence: String(row.confidence || '高'),
    revision: Number(row.revision) || 1,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
  // 考试防作弊模式：不返回参考答案与解析（与原云端 API 行为一致）
  if (!examMode) {
    q.answer = String(row.answer || '');
    q.notes = String(row.notes || '');
  }
  return q;
}

/** 判断题文本/字母 → '正确' | '错误' | ''（字母先按选项字母前缀解析，纯文本选项按字母序号映射语义） */
function judgeSemantic(raw: string, options: string[]): '正确' | '错误' | '' {
  const t = raw.trim();
  const letter = /^[A-H]$/i.exec(t);
  if (letter) {
    const upper = letter[0].toUpperCase();
    const prefixed = options.find((o) => {
      const m = /^([A-H])\s*[.、．]?\s*(.*)$/.exec(String(o).trim());
      return m && m[1] === upper;
    });
    if (prefixed) {
      const m = /^([A-H])\s*[.、．]?\s*(.*)$/.exec(prefixed.trim());
      if (m) return judgeTextSemantic(m[2]);
      return '';
    }
    // 选项为纯文本（无字母前缀，如 ["正确","错误"]）：A=第1项、B=第2项，按序号取文本解析语义
    const plain = options.map((o) => String(o).trim()).filter(Boolean);
    const idx = upper.charCodeAt(0) - 65;
    if (plain.length > 0 && idx < plain.length && !/^([A-H])\s*[.、．]/.test(plain[0])) {
      return judgeTextSemantic(plain[idx]);
    }
    return '';
  }
  return judgeTextSemantic(t);
}

function judgeTextSemantic(text: string): '正确' | '错误' | '' {
  const t = text.trim().toLowerCase();
  if (/不正确|不对|错误|错|×|false|\bf\b/.test(t)) return '错误';
  if (/正确|对|√|true|\bt\b/.test(t)) return '正确';
  return '';
}

/** 判分比对：判断题按语义归一双验证，其余题清洁比对（与原云端判分行为一致） */
function checkAnswer(
  questionType: string,
  userAnswer: string,
  correctAnswer: string,
  options: string[]
): boolean {
  const cleanUser = userAnswer.toUpperCase().replace(/[\s、.，,]/g, '');
  const cleanCorrect = correctAnswer.toUpperCase().replace(/[\s、.，,]/g, '');
  if (questionType === '判断题') {
    const userSem = judgeSemantic(userAnswer, options);
    const correctSem = judgeSemantic(correctAnswer, options);
    return userSem !== '' && userSem === correctSem;
  }
  return cleanUser !== '' && cleanUser === cleanCorrect;
}

const QUESTION_ID_RE = /^[a-zA-Z0-9_-]{1,100}$/;

function normalizeDailyQuestionType(raw: unknown): string {
  const t = String(raw ?? '').trim();
  if (t === '单项选择题' || t === '单选') return '单项选择题';
  if (t === '多项选择题' || t === '多选') return '多项选择题';
  if (t === '判断题' || t === '是非题' || t === '是非' || t === '判断') return '判断题';
  return t;
}

function roundScore2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 管理员令牌：优先读环境变量；部署平台仅注入 DATABASE_URL 时从产物内令牌文件读取 */
function resolveAdminToken(): string {
  const fromEnv = (process.env.ADMIN_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const fileToken = fs
      .readFileSync(path.join(MODULE_DIR, 'admin-token'), 'utf8')
      .trim();
    return fileToken;
  } catch {
    return '';
  }
}
const ADMIN_TOKEN = resolveAdminToken();

/** 从 Authorization 头解析并校验会话令牌；无效时已发送 401 响应并返回 null */
async function resolveAuthUser(req: express.Request, res: express.Response): Promise<string | null> {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const token = match ? match[1].trim() : '';
  if (token) {
    const username = await STORAGE.authenticate(token);
    if (username) return username;
  }
  res.status(401).json({ ok: false, message: '登录状态已失效，请重新登录。' });
  return null;
}

/** 校验请求体中的成绩记录基本形状，防止非法数据写入存储 */
function isValidRecordPayload(record: unknown): boolean {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const rec = record as { id?: unknown; submittedAt?: unknown };
  if (typeof rec.id !== 'string' || rec.id.length <= 0 || rec.id.length > 64) return false;
  if (typeof rec.submittedAt !== 'string' || Number.isNaN(Date.parse(rec.submittedAt))) {
    return false;
  }
  return true;
}

async function startServer(): Promise<void> {
  const app = express();

  app.use(express.json({ limit: '20mb' }));

  // 1. 获取标准考试蓝图（120分钟、200分、93题、6科目4题型）
  app.get('/api/exam/blueprint', (_req, res) => {
    res.json({
      success: true,
      blueprint: EXAM_BLUEPRINT,
    });
  });

  // 1.5 本地题库轻量统计：仅聚合各科/各题型数量，供首页快速加载而不拉取全量题干
  app.get('/api/questions/stats', async (req, res) => {
    try {
      await ensureSchema();
      const category =
        typeof req.query.category === 'string' && QUESTION_CATEGORIES.includes(req.query.category.trim())
          ? req.query.category.trim()
          : '普测';
      const result = await pool.query(
        `SELECT subject, question_type, COUNT(*)::int AS cnt
         FROM exam_questions
         WHERE category = $1
         GROUP BY subject, question_type`,
        [category]
      );
      const bySubject: Record<string, number> = {};
      const byType: Record<string, number> = {};
      const slots: Array<{ subject: string; questionType: string; count: number }> = [];
      let total = 0;
      for (const row of result.rows) {
        const cnt = Number(row.cnt) || 0;
        const subject = String(row.subject);
        const qType = String(row.question_type);
        total += cnt;
        bySubject[subject] = (bySubject[subject] ?? 0) + cnt;
        byType[qType] = (byType[qType] ?? 0) + cnt;
        slots.push({ subject, questionType: qType, count: cnt });
      }
      res.json({ ok: true, category, total, bySubject, byType, slots });
    } catch (error) {
      console.error('questions stats query failed', error);
      res.status(500).json({ ok: false, error: '题库统计查询失败。' });
    }
  });

  // 2. 本地题库：获取题目列表（支持 category / subject / type / limit / random / exam_mode）
  app.get('/api/questions', async (req, res) => {
    try {
      await ensureSchema();
      const category =
        typeof req.query.category === 'string' && QUESTION_CATEGORIES.includes(req.query.category.trim())
          ? req.query.category.trim()
          : '普测';
      const subject = typeof req.query.subject === 'string' ? req.query.subject.trim() : '';
      const questionType =
        (typeof req.query.type === 'string' && req.query.type.trim()) ||
        (typeof req.query.questionType === 'string' && req.query.questionType.trim()) ||
        '';
      const limit = Number(req.query.limit) || 0;
      const random =
        req.query.random === 'true' || req.query.shuffle === 'true' || req.query.random === '1';
      const examMode =
        req.query.exam_mode === 'true' || req.query.hide_answer === 'true' || req.query.exam_mode === '1';

      let sql =
        'SELECT id, subject, question_type, category, score, stem, options, answer, notes, confidence, revision, created_at, updated_at FROM exam_questions WHERE category = $1';
      const params: unknown[] = [category];
      if (subject && subject !== '全部') {
        params.push(subject);
        sql += ` AND subject = $${params.length}`;
      }
      if (questionType && questionType !== '全部') {
        params.push(questionType);
        sql += ` AND question_type = $${params.length}`;
      }
      sql += random ? ' ORDER BY random()' : ' ORDER BY updated_at DESC';
      if (limit > 0) {
        params.push(Math.min(Math.floor(limit), 1000));
        sql += ` LIMIT $${params.length}`;
      }

      const result = await pool.query(sql, params);
      res.json(result.rows.map((row) => mapQuestionRow(row, examMode)));
    } catch (error) {
      console.error('questions query failed', error);
      res.status(500).json({ error: '题库查询失败。' });
    }
  });

  // 3. 本地题库：获取单题详情（包含答案与解析）
  app.get('/api/questions/:id', async (req, res) => {
    const rawId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!QUESTION_ID_RE.test(rawId)) {
      res.status(400).json({ error: '无效的题目编号格式。' });
      return;
    }

    try {
      await ensureSchema();
      const result = await pool.query(
        'SELECT id, subject, question_type, score, stem, options, answer, notes, confidence, revision, created_at, updated_at FROM exam_questions WHERE id = $1',
        [rawId]
      );
      if (result.rowCount === 0) {
        res.status(404).json({ error: '未找到指定题目' });
        return;
      }
      res.json(mapQuestionRow(result.rows[0], false));
    } catch (error) {
      console.error('question detail query failed', error);
      res.status(500).json({ error: '查询题目详情失败。' });
    }
  });

  // 3.1 本地题库：获取单题原图（base64 存储转二进制输出，浏览器强缓存）
  app.get('/api/questions/:id/image', async (req, res) => {
    const rawId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!QUESTION_ID_RE.test(rawId)) {
      res.status(400).json({ error: '无效的题目编号格式。' });
      return;
    }
    try {
      await ensureSchema();
      const result = await pool.query(
        'SELECT image_data FROM exam_questions WHERE id = $1',
        [rawId]
      );
      const imageData = result.rows[0]?.image_data;
      const match =
        typeof imageData === 'string'
          ? /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/.exec(imageData)
          : null;
      if (!match) {
        res.status(404).json({ error: '该题目没有原图' });
        return;
      }
      const binary = Buffer.from(match[2], 'base64');
      res
        .status(200)
        .setHeader('Content-Type', match[1])
        .setHeader('Content-Length', String(binary.length))
        .setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800')
        .end(binary);
    } catch (error) {
      console.error('question image query failed', error);
      res.status(500).json({ error: '获取题目原图失败。' });
    }
  });

  // 4. 本地题库：在线交卷与服务端判分（判断题语义双重验证）
  app.post('/api/exam/submit', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: '请求体必须为 JSON 对象。' });
      return;
    }

    const rawAnswers = (body as { answers?: unknown }).answers;
    if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
      res.status(400).json({ error: '缺少有效的 answers 答案字典。' });
      return;
    }

    const sanitizedAnswers: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawAnswers as Record<string, unknown>)) {
      if (!QUESTION_ID_RE.test(key)) continue;
      if (typeof value === 'string') {
        sanitizedAnswers[key] = value.slice(0, 5000);
      }
    }
    const qIds = Object.keys(sanitizedAnswers);
    if (qIds.length === 0) {
      res.status(400).json({ error: '未提交任何答题数据' });
      return;
    }

    try {
      await ensureSchema();
      const result = await pool.query(
        'SELECT id, subject, question_type, score, options, answer, notes FROM exam_questions WHERE id = ANY($1)',
        [qIds]
      );
      const byId = new Map<string, Record<string, unknown>>();
      for (const row of result.rows) byId.set(String(row.id), row);

      let totalScore = 0;
      let earnedScore = 0;
      let correctCount = 0;
      let wrongCount = 0;

      const details = qIds.map((qid) => {
        const q = byId.get(qid);
        const userAnswer = String(sanitizedAnswers[qid] || '');
        const correctAnswer = String((q?.answer as string) || '');
        const options = Array.isArray(q?.options) ? (q.options as string[]) : [];
        const score = Number(q?.score) || 2;
        totalScore += score;
        const isCorrect = q ? checkAnswer(String(q.question_type), userAnswer, correctAnswer, options) : false;
        if (isCorrect) {
          earnedScore += score;
          correctCount++;
        } else {
          wrongCount++;
        }
        return {
          questionId: qid,
          subject: q?.subject,
          questionType: q?.question_type,
          userAnswer,
          correctAnswer,
          isCorrect,
          score,
          earnedScore: isCorrect ? score : 0,
          notes: q?.notes || '',
        };
      });

      res.json({
        ok: true,
        totalQuestions: qIds.length,
        correctCount,
        wrongCount,
        accuracyRate: Number(((correctCount / qIds.length) * 100).toFixed(1)),
        totalScore,
        earnedScore,
        details,
      });
    } catch (error) {
      console.error('submit grade failed', error);
      res.status(500).json({ error: '交卷判分异常。' });
    }
  });

  // 4.5 每日法律实务测试：获取当前上架中的测试（未上传或已下架均返回 available: false + 提示）
  app.get('/api/daily-law/active', async (req, res) => {
    const username = await resolveAuthUser(req, res);
    if (!username) return;
    try {
      await ensureSchema();
      const eligibility = await STORAGE.getEligibilityDetail(username);
      if (!eligibility.examAllowed || !eligibility.lawAllowed) {
        res.status(403).json({
          ok: false,
          message: eligibility.examAllowed
            ? '你暂无法律实务专项考试资格。'
            : '你的考试资格已被取消，无法参加测试。',
        });
        return;
      }

      const result = await pool.query(
        `SELECT id, test_date, title, description, question_count, total_score, questions
         FROM exam_daily_law_tests
         WHERE status = 'active'
         ORDER BY test_date DESC, created_at DESC
         LIMIT 1`
      );
      if ((result.rowCount ?? 0) === 0) {
        res.json({
          ok: true,
          available: false,
          message: '题目还在制作中，请耐心等待。',
        });
        return;
      }

      const row = result.rows[0] as Record<string, unknown>;
      const rawQuestions = Array.isArray(row.questions)
        ? (row.questions as Record<string, unknown>[])
        : [];
      if (rawQuestions.length === 0) {
        res.json({
          ok: true,
          available: false,
          message: '题目还在制作中，请耐心等待。',
        });
        return;
      }

      const testDate =
        row.test_date instanceof Date
          ? new Intl.DateTimeFormat('sv-SE', {
              timeZone: 'Asia/Shanghai',
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
            }).format(row.test_date)
          : String(row.test_date || '').slice(0, 10);

      // 考场防作弊剥离答案与解析
      const questions = rawQuestions.map((q, idx) => ({
        id: String(q.id || `dl-q-${idx + 1}`),
        subject: '法律实务',
        questionType: normalizeDailyQuestionType(q.questionType ?? q.type),
        score: Number(q.score) > 0 ? Number(q.score) : 0.5,
        stem: String(q.stem || ''),
        options: Array.isArray(q.options) ? (q.options as unknown[]).map((o) => String(o)) : [],
        confidence: String(q.confidence || '高'),
        revision: 1,
        createdAt: new Date().toISOString(),
      }));

      res.json({
        ok: true,
        available: true,
        test: {
          id: String(row.id),
          testDate,
          title: String(row.title),
          description: String(row.description || ''),
          questionCount: Number(row.question_count) || questions.length,
          totalScore: Number(row.total_score) || 0,
          durationMinutes: 25,
        },
        questions,
      });
    } catch (error) {
      console.error('daily-law active query failed', error);
      res.status(500).json({ ok: false, message: '每日测试加载失败，请稍后重试。' });
    }
  });

  // 4.6 每日法律实务测试：交卷判分并把成绩落库到 exam_daily_law_submissions
  app.post('/api/daily-law/submit', async (req, res) => {
    const username = await resolveAuthUser(req, res);
    if (!username) return;
    const body = req.body as {
      testId?: unknown;
      answers?: unknown;
      usedSeconds?: unknown;
    } | null;
    const testId = typeof body?.testId === 'string' ? body.testId.trim() : '';
    const rawAnswers = body?.answers;
    const usedSeconds = Math.max(0, Math.floor(Number(body?.usedSeconds) || 0));

    if (!testId) {
      res.status(400).json({ ok: false, message: '缺少每日测试编号。' });
      return;
    }
    if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
      res.status(400).json({ ok: false, message: '缺少有效的答题数据。' });
      return;
    }

    const sanitizedAnswers: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawAnswers as Record<string, unknown>)) {
      if (!QUESTION_ID_RE.test(k)) continue;
      if (typeof v === 'string') sanitizedAnswers[k] = v.slice(0, 5000);
    }

    try {
      await ensureSchema();
      const testRes = await pool.query(
        `SELECT id, title, question_count, total_score, questions
         FROM exam_daily_law_tests WHERE id = $1`,
        [testId]
      );
      if ((testRes.rowCount ?? 0) === 0) {
        res.status(404).json({ ok: false, message: '该期每日测试不存在或已被删除。' });
        return;
      }

      const testRow = testRes.rows[0] as Record<string, unknown>;
      const rawQuestions = Array.isArray(testRow.questions)
        ? (testRow.questions as Record<string, unknown>[])
        : [];

      let totalScore = 0;
      let earnedScore = 0;
      let correctCount = 0;
      let wrongCount = 0;

      const details = rawQuestions.map((q, idx) => {
        const qid = String(q.id || `dl-q-${idx + 1}`);
        const questionType = normalizeDailyQuestionType(q.questionType ?? q.type);
        const options = Array.isArray(q.options) ? (q.options as unknown[]).map((o) => String(o)) : [];
        const correctAnswer = String(q.answer || '');
        const userAnswer = String(sanitizedAnswers[qid] || '');
        const score = Number(q.score) > 0 ? Number(q.score) : 0.5;
        const notes = String(q.notes || q.analysis || '');
        const isCorrect = checkAnswer(questionType, userAnswer, correctAnswer, options);

        totalScore = roundScore2(totalScore + score);
        if (isCorrect) {
          earnedScore = roundScore2(earnedScore + score);
          correctCount += 1;
        } else {
          wrongCount += 1;
        }
        return {
          questionId: qid,
          subject: '法律实务',
          questionType,
          userAnswer,
          correctAnswer,
          isCorrect,
          score,
          earnedScore: isCorrect ? score : 0,
          notes,
        };
      });

      const submissionId = `dlsub_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const maxScore = totalScore > 0 ? totalScore : Number(testRow.total_score) || 0;
      const totalQuestions = details.length;

      await pool.query(
        `INSERT INTO exam_daily_law_submissions
           (id, test_id, username, username_lower, score, max_score, correct_count, total_count, used_seconds, answers, submitted_at)
         VALUES
           ($1, $2, $3, $4, $5::numeric, $6::numeric, $7::int, $8::int, $9::int, $10::jsonb, now())`,
        [
          submissionId,
          testId,
          username,
          username.toLowerCase(),
          earnedScore,
          maxScore,
          correctCount,
          totalQuestions,
          usedSeconds,
          JSON.stringify(sanitizedAnswers),
        ]
      );

      res.json({
        ok: true,
        submissionId,
        totalQuestions,
        correctCount,
        wrongCount,
        accuracyRate: totalQuestions > 0 ? Number(((correctCount / totalQuestions) * 100).toFixed(1)) : 0,
        totalScore: maxScore,
        earnedScore,
        details,
      });
    } catch (error) {
      console.error('daily-law submit failed', error);
      res.status(500).json({ ok: false, message: '每日测试交卷判分失败，请稍后重试。' });
    }
  });

  // 5. 用户注册（用户名 + 密码，scrypt 加盐哈希存储）
  app.post('/api/auth/register', async (req, res) => {
    if (isAuthRateLimited(req)) {
      res.status(429).json({ ok: false, message: '操作过于频繁，请稍后再试。' });
      return;
    }
    const body = req.body as { username?: unknown; password?: unknown };
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!USERNAME_RE.test(username)) {
      res.status(400).json({ ok: false, message: '用户名需为 2-20 位中文、字母、数字或下划线。' });
      return;
    }
    if (password.length < 6 || password.length > 64) {
      res.status(400).json({ ok: false, message: '密码长度需为 6-64 位。' });
      return;
    }

    try {
      const result = await STORAGE.register(username, password);
      res.status(result.ok ? 200 : 409).json(result);
    } catch {
      res.status(500).json({ ok: false, message: '账号服务暂不可用，请稍后重试。' });
    }
  });

  // 6. 用户登录
  app.post('/api/auth/login', async (req, res) => {
    if (isAuthRateLimited(req)) {
      res.status(429).json({ ok: false, message: '登录尝试过于频繁，请稍后再试。' });
      return;
    }
    const body = req.body as { username?: unknown; password?: unknown };
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    try {
      const result = await STORAGE.login(username, password);
      res.status(result.ok ? 200 : 401).json(result);
    } catch {
      res.status(500).json({ ok: false, message: '账号服务暂不可用，请稍后重试。' });
    }
  });

  // 7. 退出登录（销毁会话令牌）
  app.post('/api/auth/logout', async (req, res) => {
    const header = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (match) {
      await STORAGE.logout(match[1].trim());
    }
    res.json({ ok: true });
  });

  // 8. 获取当前登录用户的全部成绩记录
  app.get('/api/records', async (req, res) => {
    const username = await resolveAuthUser(req, res);
    if (!username) return;
    try {
      const limitParam = Number(req.query.limit);
      const limit =
        Number.isFinite(limitParam) && limitParam >= 1
          ? Math.min(Math.floor(limitParam), MAX_RECORDS_PER_USER)
          : MAX_RECORDS_PER_USER;
      res.json({ ok: true, records: await STORAGE.getRecords(username, limit) });
    } catch {
      res.status(500).json({ ok: false, message: '成绩存储服务暂不可用，请稍后重试。' });
    }
  });

  // 9. 保存一条成绩记录到当前用户名下（不再返回全量记录：大响应曾触发网关 504）
  app.post('/api/records', async (req, res) => {
    const username = await resolveAuthUser(req, res);
    if (!username) return;
    const record = (req.body as { record?: unknown }).record;
    if (!isValidRecordPayload(record)) {
      res.status(400).json({ ok: false, message: '成绩记录数据格式无效。' });
      return;
    }
    try {
      await STORAGE.saveRecord(username, record);
      // 交卷成功后结束"考试中"状态
      await STORAGE.endExamAttempt(username.toLowerCase()).catch(() => {});
      res.json({ ok: true });
    } catch {
      res.status(500).json({ ok: false, message: '成绩存储服务暂不可用，请稍后重试。' });
    }
  });

  // 9.5 批量同步成绩记录（登录时把浏览器本地缓存的历史成绩入库，按 record_id 幂等去重）
  app.post('/api/records/sync', async (req, res) => {
    const username = await resolveAuthUser(req, res);
    if (!username) return;
    const records = (req.body as { records?: unknown }).records;
    if (!Array.isArray(records)) {
      res.status(400).json({ ok: false, message: 'records 必须为数组。' });
      return;
    }
    const valid = records.filter(isValidRecordPayload).slice(0, MAX_RECORDS_PER_USER);
    try {
      for (const record of valid) {
        await STORAGE.saveRecord(username, record);
      }
      res.json({ ok: true, synced: valid.length });
    } catch {
      res.status(500).json({ ok: false, message: '成绩同步服务暂不可用，请稍后重试。' });
    }
  });

  // 11. 查询当前用户的考试资格（开考校验与考中轮询共用，以数据库当前值为准）
  // puceAllowed/lawAllowed = 总资格且未被禁止对应类别：学生点击"普测"/"法律实务"类别时校验
  app.get('/api/exam/eligibility', async (req, res) => {
    const username = await resolveAuthUser(req, res);
    if (!username) return;
    try {
      const eligibility = await STORAGE.getEligibilityDetail(username);
      res.json({
        ok: true,
        examAllowed: eligibility.examAllowed,
        puceAllowed: eligibility.puceAllowed,
        lawAllowed: eligibility.lawAllowed,
      });
    } catch {
      res.status(500).json({ ok: false, message: '考试资格服务暂不可用，请稍后重试。' });
    }
  });

  // 11.5 考中轮询：一次请求完成考试心跳上报 + 资格监听（心跳维持"考试中"状态供管理端展示）
  // 资格被取消时一并返回取消时间与原因，让学生端浮层说清"何时、为何"被结算
  app.post('/api/exam/poll', async (req, res) => {
    const username = await resolveAuthUser(req, res);
    if (!username) return;
    try {
      await STORAGE.touchExamAttempt(username.toLowerCase(), username).catch(() => {});
      const result = await pool.query(
        'SELECT exam_allowed, exam_revoked_at, exam_revoke_note, category_perms FROM exam_users WHERE username_lower = $1',
        [username.toLowerCase()]
      );
      const row = result.rows[0];
      const examAllowed = !row || row.exam_allowed === true;
      const revokedAt = row?.exam_revoked_at instanceof Date
        ? row.exam_revoked_at.toISOString()
        : row?.exam_revoked_at
          ? String(row.exam_revoked_at)
          : null;
      const revokeNote = row?.exam_revoke_note ? String(row.exam_revoke_note) : null;
      // 普测类别限制：禁止时附带禁止时间与原因，供考中强制结算提示
      const perms = (row?.category_perms && typeof row.category_perms === 'object'
        ? row.category_perms
        : {}) as Record<string, { allowed?: boolean; revokedAt?: string; note?: string }>;
      const puceEntry = perms['普测'];
      const puceBanned = puceEntry?.allowed === false;
      const puceAllowed = examAllowed && !puceBanned;
      const puceRevokedAt = puceBanned && puceEntry?.revokedAt ? String(puceEntry.revokedAt) : null;
      const puceRevokeNote = puceBanned && puceEntry?.note ? String(puceEntry.note) : null;
      // 法律实务类别限制：禁止时附带禁止时间与原因，供考中强制结算提示
      const lawEntry = perms['法律实务专项训练'];
      const lawBanned = lawEntry?.allowed === false;
      const lawAllowed = examAllowed && !lawBanned;
      const lawRevokedAt = lawBanned && lawEntry?.revokedAt ? String(lawEntry.revokedAt) : null;
      const lawRevokeNote = lawBanned && lawEntry?.note ? String(lawEntry.note) : null;
      res.json({
        ok: true,
        examAllowed,
        revokedAt,
        revokeNote,
        puceAllowed,
        puceRevokedAt,
        puceRevokeNote,
        lawAllowed,
        lawRevokedAt,
        lawRevokeNote,
      });
    } catch {
      res.status(500).json({ ok: false, message: '考试状态服务暂不可用，请稍后重试。' });
    }
  });

  // 13. 学生拉取自己的未读消息（登录后即可接收管理员消息，无需处于考试中）
  app.get('/api/messages/unread', async (req, res) => {
    const username = await resolveAuthUser(req, res);
    if (!username) return;
    try {
      const result = await pool.query(
        `SELECT id, sender, content, created_at FROM exam_messages
         WHERE username_lower = $1 AND read_at IS NULL
         ORDER BY created_at ASC LIMIT 5`,
        [username.toLowerCase()]
      );
      res.json({
        ok: true,
        messages: result.rows.map((row) => ({
          id: Number(row.id),
          sender: String(row.sender),
          content: String(row.content),
          createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
        })),
      });
    } catch (error) {
      console.error('messages unread query failed', error);
      res.status(500).json({ ok: false, message: '消息服务暂不可用，请稍后重试。' });
    }
  });

  // 14. 学生回复一条消息（回复即视为已读）
  app.post('/api/messages/reply', async (req, res) => {
    const username = await resolveAuthUser(req, res);
    if (!username) return;
    const body = req.body as { messageId?: unknown; content?: unknown };
    const messageId = Number(body.messageId);
    const content = typeof body.content === 'string' ? body.content.trim().slice(0, 500) : '';
    if (!Number.isInteger(messageId) || messageId <= 0) {
      res.status(400).json({ ok: false, message: '消息编号无效。' });
      return;
    }
    if (!content) {
      res.status(400).json({ ok: false, message: '回复内容不能为空。' });
      return;
    }
    try {
      const result = await pool.query(
        `UPDATE exam_messages
         SET reply = $3, replied_at = now(), read_at = now()
         WHERE id = $1 AND username_lower = $2`,
        [messageId, username.toLowerCase(), content]
      );
      if ((result.rowCount ?? 0) === 0) {
        res.status(404).json({ ok: false, message: '消息不存在或已失效。' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('message reply failed', error);
      res.status(500).json({ ok: false, message: '回复失败，请稍后重试。' });
    }
  });

  // 15. 学生标记消息为已读（不回复，仅确认收到）
  app.post('/api/messages/read', async (req, res) => {
    const username = await resolveAuthUser(req, res);
    if (!username) return;
    const body = req.body as { messageId?: unknown };
    const messageId = Number(body.messageId);
    if (!Number.isInteger(messageId) || messageId <= 0) {
      res.status(400).json({ ok: false, message: '消息编号无效。' });
      return;
    }
    try {
      await pool.query(
        `UPDATE exam_messages SET read_at = now()
         WHERE id = $1 AND username_lower = $2 AND read_at IS NULL`,
        [messageId, username.toLowerCase()]
      );
      res.json({ ok: true });
    } catch (error) {
      console.error('message read failed', error);
      res.status(500).json({ ok: false, message: '操作失败，请稍后重试。' });
    }
  });

  // 12. 管理端：取消/恢复考试资格（需 ADMIN_TOKEN；单条 UPDATE 原子生效）
  app.post('/api/admin/eligibility', async (req, res) => {
    const incomingToken = typeof req.headers['x-admin-token'] === 'string' ? req.headers['x-admin-token'] : '';
    if (!ADMIN_TOKEN || !timingSafeEqualString(incomingToken, ADMIN_TOKEN)) {
      res.status(403).json({ ok: false, message: '管理员令牌无效。' });
      return;
    }
    const body = req.body as { username?: unknown; allowed?: unknown; note?: unknown };
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const allowed = body.allowed === true;
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 200) : null;

    if (!username) {
      res.status(400).json({ ok: false, message: '缺少 username。' });
      return;
    }
    try {
      const hit = await STORAGE.setEligibility(username.toLowerCase(), allowed, note);
      if (!hit) {
        res.status(404).json({ ok: false, message: '用户不存在。' });
        return;
      }
      res.json({ ok: true, username, examAllowed: allowed });
    } catch {
      res.status(500).json({ ok: false, message: '资格更新失败，请稍后重试。' });
    }
  });

  // 10. 删除当前用户的一条成绩记录
  app.delete('/api/records/:id', async (req, res) => {
    const username = await resolveAuthUser(req, res);
    if (!username) return;
    const rawId = typeof req.params.id === 'string' ? req.params.id : '';
    try {
      await STORAGE.deleteRecord(username, rawId);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ ok: false, message: '成绩存储服务暂不可用，请稍后重试。' });
    }
  });

  // JSON 语法错误处理
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({
        ok: false,
        message: '请求体 JSON 格式错误。',
      });
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV !== 'production') {
    // 开发分支动态加载 vite，生产构建（esbuild 打包）不会引入该依赖
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // 生产形态：server.cjs 与静态产物同目录（部署包 output_dir 与本地 vite dist 布局一致）
    const distDir = MODULE_DIR;
    // index.html 禁止缓存：每次部署新版前端后，访问者必须拿到最新页面结构；
    // no-store 双保险防 CDN/网关缓存旧 HTML，带 hash 的静态资源天然缓存安全
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Exam server running at http://localhost:${PORT} (local question bank: exam_questions)`);
  });
}

startServer();
