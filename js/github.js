/* Optional GitHub sync: reads and writes data.json in the repo via the API.
   Credentials stay in this browser; they are never part of the saved data. */
(function (global) {
  'use strict';

  var CONF_KEY = 'budget.sync.config';
  var TOKEN_KEY = 'budget.sync.token';
  var PATH = 'data.json';

  function getConfig() {
    var conf = { repo: '', branch: 'main', lastSynced: 0 };
    try {
      var raw = localStorage.getItem(CONF_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        conf.repo = parsed.repo || '';
        conf.branch = parsed.branch || 'main';
        conf.sha = parsed.sha || null;
        conf.lastSynced = parsed.lastSynced || 0;
      }
    } catch (err) { /* fall back to blank config */ }
    return conf;
  }

  // The state.updatedAt value as of the last successful transfer. Anything
  // newer than this exists only on this device.
  function markSynced(updatedAt) {
    var conf = getConfig();
    conf.lastSynced = updatedAt || 0;
    setConfig(conf);
  }

  function setConfig(conf) {
    localStorage.setItem(CONF_KEY, JSON.stringify(conf));
  }

  function getToken() {
    return localStorage.getItem(TOKEN_KEY) || '';
  }

  function setToken(token) {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  }

  function isEnabled() {
    var c = getConfig();
    return Boolean(c.repo && getToken());
  }

  function apiURL(conf) {
    return 'https://api.github.com/repos/' + conf.repo + '/contents/' + PATH;
  }

  function headers() {
    return {
      Authorization: 'Bearer ' + getToken(),
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
  }

  // btoa only handles Latin-1, so round-trip through UTF-8 byte strings.
  function encodeBase64(text) {
    var bytes = new TextEncoder().encode(text);
    var binary = '';
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function decodeBase64(b64) {
    var binary = atob(String(b64).replace(/\n/g, ''));
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function describeError(res, body) {
    if (res.status === 401) return 'Token rejected (401). Check that it has not expired.';
    if (res.status === 403) return 'Forbidden (403). The token needs Contents: Read and write on this repo.';
    if (res.status === 404) return 'Not found (404). Check the owner/repo name and token access.';
    if (res.status === 409) return 'Conflict (409). Pull first, then push.';
    var msg = body && body.message ? body.message : res.statusText;
    return 'GitHub error ' + res.status + ': ' + msg;
  }

  function pull() {
    var conf = getConfig();
    if (!conf.repo || !getToken()) return Promise.reject(new Error('Sync is not configured.'));

    var url = apiURL(conf) + '?ref=' + encodeURIComponent(conf.branch || 'main') + '&t=' + Date.now();
    return fetch(url, { headers: headers(), cache: 'no-store' }).then(function (res) {
      if (res.status === 404) {
        // No data.json in the repo yet; the first push will create it.
        conf.sha = null;
        setConfig(conf);
        return null;
      }
      return res.json().then(function (body) {
        if (!res.ok) throw new Error(describeError(res, body));
        conf.sha = body.sha;
        setConfig(conf);
        return JSON.parse(decodeBase64(body.content));
      });
    });
  }

  // `keepalive` lets a push started as the app is being backgrounded run to
  // completion instead of being cancelled with the page.
  function push(state, keepalive) {
    var conf = getConfig();
    if (!conf.repo || !getToken()) return Promise.reject(new Error('Sync is not configured.'));

    var payload = {
      message: 'Update budget data (' + new Date().toISOString() + ')',
      content: encodeBase64(JSON.stringify(state, null, 2)),
      branch: conf.branch || 'main'
    };
    if (conf.sha) payload.sha = conf.sha;

    return fetch(apiURL(conf), {
      method: 'PUT',
      keepalive: Boolean(keepalive),
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers()),
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().then(function (body) {
        if (!res.ok) {
          // A stale sha means the file moved on elsewhere; re-read it and retry once.
          if (res.status === 409 || res.status === 422) {
            return pull().then(function () {
              var retryConf = getConfig();
              payload.sha = retryConf.sha;
              return fetch(apiURL(retryConf), {
                method: 'PUT',
                headers: Object.assign({ 'Content-Type': 'application/json' }, headers()),
                body: JSON.stringify(payload)
              }).then(function (r2) {
                return r2.json().then(function (b2) {
                  if (!r2.ok) throw new Error(describeError(r2, b2));
                  retryConf.sha = b2.content.sha;
                  setConfig(retryConf);
                  return b2;
                });
              });
            });
          }
          throw new Error(describeError(res, body));
        }
        conf.sha = body.content.sha;
        setConfig(conf);
        return body;
      });
    });
  }

  global.Sync = {
    getConfig: getConfig,
    setConfig: setConfig,
    markSynced: markSynced,
    getToken: getToken,
    setToken: setToken,
    isEnabled: isEnabled,
    pull: pull,
    push: push
  };
})(window);
