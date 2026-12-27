import axios from "axios";

const API_BASE_URL =
  import.meta.env.VITE_API_URL || "http://localhost:5000/api";

const api = axios.create({
  baseURL: API_BASE_URL,
});

// ---------------------------------------------------------------- session storage
// The access token lasts 15 minutes; the refresh token renews it and is
// replaced on every renewal. Both live in this browser's localStorage.
export const session = {
  token: () => localStorage.getItem("admin_token"),
  refreshToken: () => localStorage.getItem("admin_refresh"),
  save: ({ token, refreshToken, user }) => {
    if (token) localStorage.setItem("admin_token", token);
    if (refreshToken) localStorage.setItem("admin_refresh", refreshToken);
    if (user) localStorage.setItem("admin_user", JSON.stringify(user));
  },
  clear: () => {
    localStorage.removeItem("admin_token");
    localStorage.removeItem("admin_refresh");
    localStorage.removeItem("admin_user");
  },
};

api.interceptors.request.use(
  (config) => {
    const token = session.token();
    if (token) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// A refresh token works once, so only one tab may renew at a time. The others
// wait and then find the new token. (Browsers offer locks on https and localhost.)
const LOCK = "civicfix-session";
const oneTabAtATime = async (work) => {
  if (!navigator.locks) return work();
  const first = await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => lock && { result: await work() });
  if (first) return first.result;
  return navigator.locks.request(LOCK, async () => {
    // Another tab has just renewed. What it stored takes a moment to reach this one.
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    return work();
  });
};

const renew = async (expired) => {
  const current = session.token();
  if (current && current !== expired) return current; // another tab was first
  const refreshToken = session.refreshToken();
  if (!refreshToken) throw Object.assign(new Error("No session"), { sessionEnded: true });
  try {
    const { data } = await axios.post(`${API_BASE_URL}/auth/refresh`, { refreshToken });
    session.save(data);
    return data.token;
  } catch (error) {
    // Only the server can say that the session is over. A lost connection or a
    // busy server must not sign anybody out.
    error.sessionEnded = error.response?.status === 401;
    throw error;
  }
};

// One renewal at a time, shared by all requests that hit an expired token.
let refreshing = null;
const renewSession = (expired) => {
  if (!refreshing) {
    refreshing = oneTabAtATime(() => renew(expired)).finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
};

const goToLogin = () => {
  session.clear();
  if (window.location.pathname !== "/login") {
    window.location.replace("/login");
  }
};

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const { config, response } = error;
    const isAuthCall = /\/auth\/(login|refresh|logout|password|google)/.test(config?.url || "");
    if (response?.status === 401 && !isAuthCall) {
      if (response.data?.code === "TOKEN_EXPIRED" && !config._retried) {
        let token;
        try {
          token = await renewSession(String(config.headers.Authorization || "").replace(/^Bearer /, ""));
        } catch (renewError) {
          if (!renewError.sessionEnded) return Promise.reject(renewError);
          goToLogin();
          return Promise.reject(error);
        }
        config._retried = true;
        config.headers.Authorization = `Bearer ${token}`;
        return api(config);
      } else {
        goToLogin();
      }
    }
    return Promise.reject(error);
  }
);

export const adminAuth = {
  login: async (email, password) => {
    const response = await api.post("/auth/login", { email, password });
    return response.data;
  },
  logout: async () => {
    try {
      await api.post("/auth/logout", { refreshToken: session.refreshToken() });
    } catch {
      // Signing out locally still works if the server can't be reached.
    }
    session.clear();
  },
  // Ends a session we are not going to keep (e.g. a citizen signing in here).
  endSession: async (refreshToken) => {
    try {
      await axios.post(`${API_BASE_URL}/auth/logout`, { refreshToken });
    } catch {
      // ignore
    }
  },
  providers: async () => (await api.get("/auth/providers")).data,
  forgotPassword: async (email) => (await api.post("/auth/password/forgot", { email })).data,
  resetPassword: async (email, code, newPassword) =>
    (await api.post("/auth/password/reset", { email, code, newPassword })).data,
  googleStartUrl: () => `${API_BASE_URL}/auth/google/start?client=admin`,
  googleExchange: async (code) => (await api.post("/auth/google/exchange", { code })).data,
};

export const authAPI = {
  me: async () => (await api.get("/auth/me")).data.user,
  changePassword: async (currentPassword, newPassword) =>
    (await api.post("/auth/change-password", { currentPassword, newPassword })).data,
};

export const usersAPI = {
  listStaff: async () => (await api.get("/auth/users", { params: { role: "staff,admin" } })).data.users,
  createStaff: async ({ name, email, role }) => (await api.post("/auth/staff", { name, email, role })).data,
  updateRole: async (id, role) => (await api.patch(`/auth/users/${id}`, { role })).data.user,
  resetPassword: async (id) => (await api.post(`/auth/users/${id}/reset-password`)).data,
};

// The small copy of a photo stored on the server, for lists. Other URLs are left alone.
export const thumbUrl = (url) => (url && url.includes("/uploads/") ? `${url}?size=thumb` : url);

// "Too many requests" etc. in words, whatever shape the error has.
export const errorText = (err, fallback) =>
  err.response?.data?.message || err.response?.data?.errors?.[0]?.msg || err.message || fallback;

export const issuesAPI = {
  // One page of issues and how many match in all.
  list: async (params, { signal } = {}) => {
    const response = await api.get("/issues", { params, signal });
    return { issues: response.data, total: Number(response.headers["x-total-count"] ?? response.data.length) };
  },
  // Only what the map needs of every issue (the newest 5,000).
  map: async (params, { signal } = {}) => {
    const response = await api.get("/issues/map", { params, signal });
    return { issues: response.data, total: Number(response.headers["x-total-count"] ?? response.data.length) };
  },
  // Saves the matching issues as a spreadsheet.
  exportCsv: async (params) => {
    try {
      const response = await api.get("/issues/export.csv", { params, responseType: "blob" });
      const name = /filename="([^"]+)"/.exec(response.headers["content-disposition"] || "")?.[1] || "civicfix-issues.csv";
      const link = document.createElement("a");
      link.href = URL.createObjectURL(response.data);
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    } catch (err) {
      // The error arrives as a file too; turn it back into a message.
      if (err.response?.data instanceof Blob) {
        try {
          err.response.data = JSON.parse(await err.response.data.text());
        } catch {
          err.response.data = {};
        }
      }
      throw err;
    }
  },
  categories: async () => (await api.get("/issues/categories")).data,
  // { from, to } as YYYY-MM-DD (default: last 30 days); days are counted in the browser's time zone.
  stats: async (params = {}) =>
    (await api.get("/issues/stats", { params: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone, ...params } })).data,
  // Staff and admins an issue can be assigned to.
  assignees: async () => (await api.get("/issues/assignees")).data,
  // Any of { status, category, note, priority, assigned_to, due_date }; a note alone is allowed.
  update: async (id, changes) => (await api.put(`/issues/${id}`, changes)).data,
  getById: async (id) => {
    const response = await api.get(`/issues/${id}`);
    return response.data;
  },
  updateStatus: async (id, status) => {
    const response = await api.put(`/issues/${id}`, { status });
    return response.data;
  },
  delete: async (id) => {
    const response = await api.delete(`/issues/${id}`);
    return response.data;
  },
  uploadImage: async (id, imageFile, extra = {}) => {
    const formData = new FormData();
    formData.append("image", imageFile);
    Object.entries(extra).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        formData.append(key, String(value));
      }
    });

    const response = await api.put(`/issues/${id}`, formData);
    return response.data;
  },
};

export const repairsAPI = {
  // state: due, upcoming or done.
  list: async (params, { signal } = {}) => {
    const response = await api.get("/repair-checks", { params, signal });
    return { checks: response.data, total: Number(response.headers["x-total-count"] ?? response.data.length) };
  },
  counts: async () => (await api.get("/repair-checks/counts")).data,
  // Contractors and agencies named before.
  parties: async () => (await api.get("/repair-checks/parties")).data,
  // What was found. Returns the issue.
  record: async (checkId, { result, note, photo, position }) => {
    const form = new FormData();
    form.append("result", result);
    if (note) form.append("note", note);
    if (position) {
      form.append("latitude", String(position.latitude));
      form.append("longitude", String(position.longitude));
    }
    if (photo) form.append("image", photo);
    return (await api.post(`/repair-checks/${checkId}/result`, form)).data;
  },
  plan: async (issueId, visit) => (await api.post(`/issues/${issueId}/repair-checks`, visit)).data,
  notice: async (issueId, lang = "en") => (await api.get(`/issues/${issueId}/notice`, { params: { lang } })).data,
  recordNotice: async (issueId, notice) => (await api.post(`/issues/${issueId}/notice`, notice)).data,
};

// What somebody saw at a place, as a form with the photo. `client_ref` makes sending it twice harmless.
const visitForm = ({ result, note, photoNo, photo, position, ref }) => {
  const form = new FormData();
  form.append("result", result);
  if (note) form.append("note", note);
  if (photoNo) form.append("photo_no", photoNo);
  if (position) {
    form.append("latitude", String(position.latitude));
    form.append("longitude", String(position.longitude));
  }
  if (ref) form.append("client_ref", ref);
  if (photo) form.append("image", photo);
  return form;
};

// What another agency has to repair: an issue, or a complaint from the city's
// files. All return the issue or the complaint.
const handovers = (base) => ({
  send: async (id, details) => (await api.post(`${base}/${id}/handover`, details)).data,
  update: async (id, details) => (await api.put(`${base}/${id}/handover`, details)).data,
  giveBack: async (id, note) => (await api.post(`${base}/${id}/handover/return`, { note })).data,
  confirm: async (id, { photo, note }) => {
    const form = new FormData();
    if (note) form.append("note", note);
    form.append("image", photo);
    return (await api.post(`${base}/${id}/handover/confirm`, form)).data;
  },
});
export const handoverAPI = handovers("/issues");
export const recordHandoverAPI = handovers("/city/records");

// The city's own complaints and works, and what follows from them.
export const cityAPI = {
  summary: async () => (await api.get("/city/summary")).data,
  records: async (params, { signal } = {}) => {
    const response = await api.get("/city/records", { params, signal });
    return { records: response.data, total: Number(response.headers["x-total-count"] ?? response.data.length) };
  },
  record: async (id) => (await api.get(`/city/records/${id}`)).data,
  place: async (id) => (await api.get(`/city/records/${id}/place`)).data,
  spreadsheet: async (params) => (await api.get("/city/records.csv", { params, responseType: "blob" })).data,
  decide: async (id, decision) => (await api.post(`/city/records/${id}/decision`, decision)).data,
  visit: async (id, seen) => (await api.post(`/city/records/${id}/visits`, visitForm(seen))).data,
  imports: async () => (await api.get("/city/imports")).data,
  upload: async ({ kind, placeKind, file, onProgress }) => {
    const form = new FormData();
    form.append("file", file);
    return (
      await api.post("/city/imports", form, {
        params: { kind, ...(placeKind && { place_kind: placeKind }) },
        timeout: 0,
        onUploadProgress: ({ loaded, total }) => total && onProgress?.(loaded / total),
      })
    ).data;
  },
  removeImport: async (id) => (await api.delete(`/city/imports/${id}`)).data,
  refusedRows: async (id) => (await api.get(`/city/imports/${id}/refused.csv`, { responseType: "blob" })).data,
  wards: async (category) => (await api.get("/city/wards", { params: category ? { category } : {} })).data,
  contractors: async () => (await api.get("/city/contractors")).data,
  rules: async () => (await api.get("/city/note-rules")).data,
  saveRules: async (text) => (await api.put("/city/note-rules", { text })).data,
  tryNote: async (note, rules) => (await api.post("/city/note-rules/try", { note, ...(rules && { rules }) })).data,
  rain: async () => (await api.get("/city/rain")).data,
  addRain: async (day, mm) => (await api.post("/city/rain", { day, mm })).data,
  risk: async () => (await api.get("/city/risk")).data,
  learn: async () => (await api.post("/city/risk/learn")).data,
  restoreTests: async () => (await api.get("/city/restore-tests")).data,
};

export const trialsAPI = {
  list: async () => (await api.get("/trials")).data,
  get: async (id) => (await api.get(`/trials/${id}`)).data,
  start: async (trial) => (await api.post("/trials", trial)).data,
  visit: async (id, number, seen) => (await api.post(`/trials/${id}/sites/${number}/visits`, visitForm(seen))).data,
  day: async (id, entry) => (await api.put(`/trials/${id}/days`, entry)).data,
  fault: async (id, fault) => (await api.post(`/trials/${id}/faults`, fault)).data,
  fixFault: async (id, faultId, change) => (await api.put(`/trials/${id}/faults/${faultId}`, change)).data,
  finish: async (id, reason) => (await api.post(`/trials/${id}/finish`, { reason: reason || null })).data,
};

export const notificationsAPI = {
  list: async () => (await api.get("/notifications", { params: { limit: 15 } })).data,
  unread: async () => (await api.get("/notifications/unread")).data.unread,
  // Everything when no ids are given.
  markRead: async (ids) => (await api.post("/notifications/read", ids ? { ids } : {})).data.unread,
};

export const auditAPI = {
  list: async (params) => {
    const response = await api.get("/audit", { params });
    return { entries: response.data, total: Number(response.headers["x-total-count"] ?? response.data.length) };
  },
};

export default api;
