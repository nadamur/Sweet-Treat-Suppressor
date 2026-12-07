/* Talks to /api/data, which is the only thing that reaches MongoDB.
   Every call resolves to an object with a `status` so the UI can react
   without having to interpret HTTP codes. */
(function (global) {
  'use strict';

  var ENDPOINT = 'api/data';
  var SECRET_KEY = 'budget.cloud.secret';
  var META_KEY = 'budget.cloud.meta';

  function getSecret() {
    return localStorage.getItem(SECRET_KEY) || '';
  }

  function setSecret(value) {
    if (value) localStorage.setItem(SECRET_KEY, value);
    else localStorage.removeItem(SECRET_KEY);
  }

  function meta() {
    try {
      return JSON.parse(localStorage.getItem(META_KEY) || '{}');
    } catch (err) {
      return {};
    }
  }

  // The state.updatedAt value as of the last successful transfer. Anything
  // newer than this exists only on this device.
  function getLastSynced() {
    return meta().lastSynced || 0;
  }

  function markSynced(updatedAt) {
    localStorage.setItem(META_KEY, JSON.stringify({ lastSynced: updatedAt || 0 }));
  }

  function headers(extra) {
    var h = extra || {};
    var secret = getSecret();
    if (secret) h['x-app-secret'] = secret;
    return h;
  }

  function readBody(res) {
    return res.text().then(function (text) {
      if (!text) return null;
      try { return JSON.parse(text); } catch (err) { return null; }
    });
  }

  function load() {
    return fetch(ENDPOINT, { headers: headers(), cache: 'no-store' })
      .then(function (res) {
        if (res.status === 401) return { status: 'auth' };
        // No function behind this path: the app is running somewhere without
        // the API, so it has to stay on local storage alone.
        if (res.status === 404 || res.status === 405) return { status: 'absent' };
        return readBody(res).then(function (body) {
          if (!res.ok) {
            return { status: 'error', message: (body && body.error) || ('Server error ' + res.status) };
          }
          return { status: 'ok', state: body };
        });
      })
      .catch(function () {
        return { status: 'offline' };
      });
  }

  function save(state, baseUpdatedAt, keepalive) {
    return fetch(ENDPOINT, {
      method: 'PUT',
      keepalive: Boolean(keepalive),
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ state: state, baseUpdatedAt: baseUpdatedAt || 0 })
    })
      .then(function (res) {
        if (res.status === 401) return { status: 'auth' };
        if (res.status === 404 || res.status === 405) return { status: 'absent' };
        return readBody(res).then(function (body) {
          if (res.status === 409) return { status: 'conflict', state: body && body.state };
          if (!res.ok) {
            return { status: 'error', message: (body && body.error) || ('Server error ' + res.status) };
          }
          return { status: 'ok' };
        });
      })
      .catch(function () {
        return { status: 'offline' };
      });
  }

  global.Cloud = {
    getSecret: getSecret,
    setSecret: setSecret,
    getLastSynced: getLastSynced,
    markSynced: markSynced,
    load: load,
    save: save
  };
})(window);
