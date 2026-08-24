'use strict';

(() => {
  let mode = null;
  let token = null;
  let adminToken = null;
  let onAuthExpired = null;
  let onModeDetected = null;

  async function detect() {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetch('api/menu', { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error('bad status');
      const data = await res.json();
      if (!data || !Array.isArray(data.items)) throw new Error('not api');
      mode = 'remote';
    } catch (_) {
      mode = 'local';
    }
    if (onModeDetected) onModeDetected(mode);
    return mode;
  }

  class ApiError extends Error {
    constructor(status, message, authExpired) {
      super(message);
      this.status = status;
      this.authExpired = !!authExpired;
    }
  }

  function localRequest(path, { method = 'GET', body, admin } = {}) {
    try {
      return LocalAPI.handle(method, path, body, {
        token,
        adminToken: admin !== undefined ? admin : adminToken
      });
    } catch (err) {
      throw new ApiError(err.localStatus || 400, err.message, err.authExpired);
    }
  }

  async function remoteRequest(path, { method = 'GET', body, headers = {}, adminPass, admin } = {}) {
    const finalHeaders = { ...headers };
    if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';
    if (token && !path.startsWith('api/admin')) finalHeaders['Authorization'] = `Bearer ${token}`;
    const admCred = adminPass ?? admin ?? adminToken;
    if (path.startsWith('api/admin') && admCred)
      finalHeaders['x-admin-token'] = admCred;

    const res = await fetch(path, {
      method,
      headers: finalHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status})`, res.status === 401);
    return data;
  }

  async function request(path, opts = {}) {
    if (opts.adminPass !== undefined && opts.admin === undefined)
      opts = { ...opts, admin: opts.adminPass };
    path = String(path).replace(/^\/+/, '');
    if (!mode) await detect();
    if (mode === 'remote') {
      try {
        return await remoteRequest(path, opts);
      } catch (err) {
        if (err instanceof TypeError) {
          mode = 'local';
          if (onModeDetected) onModeDetected(mode);
          return localRequest(path, opts);
        }
        throw err;
      }
    }
    return localRequest(path, opts);
  }

  window.BfcApi = {
    detect,
    get mode() { return mode; },
    setToken(t) { token = t; },
    setAdminToken(t) { adminToken = t; },
    set onAuthExpired(fn) { onAuthExpired = fn; },
    set onModeDetected(fn) { onModeDetected = fn; },
    request,
    admin(path, opts = {}) { return request(path, opts); }
  };
})();
