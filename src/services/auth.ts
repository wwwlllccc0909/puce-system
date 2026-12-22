import type { ExamAttemptRecord } from '../types/exam';

export interface AuthUser {
  username: string;
  token: string;
}

const AUTH_STORAGE_KEY = 'hn_exam_auth_v1';

/** 账号接口与本站同源部署，直接使用相对路径 */
function authRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  return fetch(path, {
    ...init,
    headers: {
      ...(init.headers || {}),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    cache: 'no-store',
  }).then(async (res) => {
    const data = (await res.json().catch(() => null)) as (T & { ok?: boolean; message?: string }) | null;
    if (!res.ok || !data || data.ok !== true) {
      throw new Error(data?.message || `请求失败（状态码 ${res.status}）`);
    }
    return data as T;
  });
}

export function loadAuthUser(): AuthUser | null {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthUser>;
    if (typeof parsed?.username === 'string' && typeof parsed?.token === 'string') {
      return { username: parsed.username, token: parsed.token };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveAuthUser(user: AuthUser): void {
  window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
}

export function clearAuthUser(): void {
  window.localStorage.removeItem(AUTH_STORAGE_KEY);
}

export async function registerUser(username: string, password: string): Promise<AuthUser> {
  const data = await authRequest<{ ok: true; token: string; username: string }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  return { username: data.username, token: data.token };
}

export async function loginUser(username: string, password: string): Promise<AuthUser> {
  const data = await authRequest<{ ok: true; token: string; username: string }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  return { username: data.username, token: data.token };
}

export async function logoutUser(token: string): Promise<void> {
  try {
    await authRequest('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({}),
    });
  } catch {
    // 退出登录失败不阻塞本地登出
  }
}

/** 拉取云端成绩记录（默认取最近 10 条：单条记录含整卷题目数据，全量响应过大曾触发网关 504） */
export async function fetchServerRecords(token: string, limit = 10): Promise<ExamAttemptRecord[]> {
  const data = await authRequest<{ ok: true; records: ExamAttemptRecord[] }>(
    `/api/records?limit=${limit}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  return Array.isArray(data.records) ? data.records : [];
}

/** 保存一条成绩记录到服务端对应账号（保存成功即可，云端列表在登录/刷新时拉取） */
export async function saveRecordToServer(token: string, record: ExamAttemptRecord): Promise<void> {
  await authRequest<{ ok: true }>('/api/records', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ record }),
  });
}

export async function deleteRecordOnServer(token: string, recordId: string): Promise<void> {
  await authRequest<{ ok: true }>(`/api/records/${encodeURIComponent(recordId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
}

/** 查询当前用户的考试资格（以服务端数据库为准）；puceAllowed/lawAllowed 额外叠加普测/法律实务类别限制 */
export async function fetchEligibility(token: string): Promise<{
  examAllowed: boolean;
  puceAllowed: boolean;
  lawAllowed: boolean;
}> {
  const data = await authRequest<{
    ok: true;
    examAllowed: boolean;
    puceAllowed?: boolean;
    lawAllowed?: boolean;
  }>(
    '/api/exam/eligibility',
    { headers: { Authorization: `Bearer ${token}` } }
  );
  return {
    examAllowed: data.examAllowed === true,
    puceAllowed: data.puceAllowed !== false,
    lawAllowed: data.lawAllowed !== false,
  };
}

/** 考中轮询：上报考试心跳（维持"考试中"状态）并获取最新资格；资格被取消时附带取消时间与原因 */
export async function pollExamStatus(token: string): Promise<{
  examAllowed: boolean;
  revokedAt?: string | null;
  revokeNote?: string | null;
  puceAllowed: boolean;
  puceRevokedAt?: string | null;
  puceRevokeNote?: string | null;
  lawAllowed: boolean;
  lawRevokedAt?: string | null;
  lawRevokeNote?: string | null;
}> {
  const data = await authRequest<{
    ok: true;
    examAllowed: boolean;
    revokedAt?: string | null;
    revokeNote?: string | null;
    puceAllowed?: boolean;
    puceRevokedAt?: string | null;
    puceRevokeNote?: string | null;
    lawAllowed?: boolean;
    lawRevokedAt?: string | null;
    lawRevokeNote?: string | null;
  }>('/api/exam/poll', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({}),
  });
  return {
    examAllowed: data.examAllowed === true,
    revokedAt: typeof data.revokedAt === 'string' ? data.revokedAt : null,
    revokeNote: typeof data.revokeNote === 'string' ? data.revokeNote : null,
    puceAllowed: data.puceAllowed !== false,
    puceRevokedAt: typeof data.puceRevokedAt === 'string' ? data.puceRevokedAt : null,
    puceRevokeNote: typeof data.puceRevokeNote === 'string' ? data.puceRevokeNote : null,
    lawAllowed: data.lawAllowed !== false,
    lawRevokedAt: typeof data.lawRevokedAt === 'string' ? data.lawRevokedAt : null,
    lawRevokeNote: typeof data.lawRevokeNote === 'string' ? data.lawRevokeNote : null,
  };
}

/** 学生收到的管理员消息 */
export interface AdminMessage {
  id: number;
  sender: string;
  content: string;
  createdAt: string;
}

/** 拉取当前登录学生的未读管理员消息（登录后即可接收，无需处于考试中） */
export async function fetchUnreadMessages(token: string): Promise<AdminMessage[]> {
  const data = await authRequest<{ ok: true; messages: AdminMessage[] }>('/api/messages/unread', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return Array.isArray(data.messages) ? data.messages : [];
}

/** 回复一条管理员消息（回复即视为已读） */
export async function replyToMessage(token: string, messageId: number, content: string): Promise<void> {
  await authRequest('/api/messages/reply', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ messageId, content }),
  });
}

/** 标记一条管理员消息为已读（不回复） */
export async function markMessageRead(token: string, messageId: number): Promise<void> {
  await authRequest('/api/messages/read', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ messageId }),
  });
}

/** 登录/注册后把浏览器本地缓存的历史成绩批量同步到服务器（按记录 id 幂等去重），返回同步条数 */
export async function syncRecordsToServer(token: string, records: ExamAttemptRecord[]): Promise<number> {
  const data = await authRequest<{ ok: true; synced: number }>('/api/records/sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ records }),
  });
  return typeof data.synced === 'number' ? data.synced : 0;
}
