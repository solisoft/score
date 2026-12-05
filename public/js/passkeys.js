// Passkeys in the browser (#1258), no dependency. Wires, inside an element
// marked [data-passkeys] (which carries the messages, in the page's
// language: data-unsupported, data-failed):
//
//   [data-passkey-add]      the account page's form: the password (and code)
//                           ask the options, the browser makes the passkey,
//                           its answer is sent with the name typed
//   [data-passkey-sign-in]  the sign-in page's button: a passkey signs in,
//                           with the form's Remember me and return page
//   [data-passkey-admin]    the admin's page: the passkey opens the section
//
// Each element gives its two addresses (data-options-url, data-url); the
// answer's `redirect` is where to go next. The CSRF token is the page's
// _csrf_token field, sent as X-CSRF-Token. Instant navigation swaps pages
// without running this again: `init` runs on load and on soli:load, and
// marks what it wired (docs/app/public-js.md).
(function () {
  "use strict";

  // Several pages carry this script: it runs once a tab all the same.
  if (window.__scorePasskeys) return;
  window.__scorePasskeys = true;

  function toBytes(base64url) {
    var base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
    while (base64.length % 4) base64 += "=";
    var binary = atob(base64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function toBase64url(buffer) {
    var bytes = new Uint8Array(buffer);
    var binary = "";
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function described(list) {
    return (list || []).map(function (item) {
      return Object.assign({}, item, { id: toBytes(item.id) });
    });
  }

  // The server's JSON options as navigator.credentials wants them.
  function creationOptions(json) {
    return Object.assign({}, json, {
      challenge: toBytes(json.challenge),
      user: Object.assign({}, json.user, { id: toBytes(json.user.id) }),
      excludeCredentials: described(json.excludeCredentials),
    });
  }

  function requestOptions(json) {
    return Object.assign({}, json, {
      challenge: toBytes(json.challenge),
      allowCredentials: described(json.allowCredentials),
    });
  }

  // A PublicKeyCredential as the JSON the server checks (its toJSON()).
  function credentialJSON(credential) {
    var response = credential.response;
    var json = {
      id: credential.id,
      rawId: toBase64url(credential.rawId),
      type: credential.type,
      authenticatorAttachment: credential.authenticatorAttachment || null,
      clientExtensionResults: credential.getClientExtensionResults ? credential.getClientExtensionResults() : {},
      response: { clientDataJSON: toBase64url(response.clientDataJSON) },
    };
    if (response.attestationObject) {
      json.response.attestationObject = toBase64url(response.attestationObject);
      json.response.transports = response.getTransports ? response.getTransports() : [];
    } else {
      json.response.authenticatorData = toBase64url(response.authenticatorData);
      json.response.signature = toBase64url(response.signature);
      json.response.userHandle = response.userHandle ? toBase64url(response.userHandle) : null;
    }
    return json;
  }

  function csrf() {
    var field = document.querySelector('input[name="_csrf_token"]');
    return field ? field.value : "";
  }

  // POST `body` as JSON; the answer's JSON, or an Error with its message.
  function post(url, body, failed) {
    return fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json", "X-CSRF-Token": csrf() },
      body: JSON.stringify(body || {}),
    }).then(function (response) {
      return response
        .json()
        .catch(function () {
          return {};
        })
        .then(function (json) {
          if (!response.ok) throw new Error(json.error || failed);
          return json;
        });
    });
  }

  function say(root, slot, error) {
    // The person closing the browser's window is no error to show.
    if (error && (error.name === "NotAllowedError" || error.name === "AbortError")) return;
    var message = error && error.message ? error.message : root.dataset.failed;
    if (error && error.name && error.name !== "Error") message = root.dataset.failed;
    slot.textContent = message;
    slot.hidden = false;
  }

  function supported() {
    return Boolean(window.PublicKeyCredential && navigator.credentials);
  }

  // To `target`. The same page with another #part is only a scroll to the
  // browser: it is loaded again, to show what changed.
  function go(target) {
    var url = new URL(target, window.location.href);
    var here = window.location;
    var samePage = url.origin === here.origin && url.pathname === here.pathname && url.search === here.search;
    window.location.assign(url.href);
    if (samePage) window.location.reload();
  }

  // Runs `ceremony` for the control `el`: busy while it runs, its error said.
  function run(root, el, ceremony) {
    var slot = root.querySelector("[data-passkey-error]");
    slot.hidden = true;
    if (!supported()) return say(root, slot, new Error(root.dataset.unsupported));
    var button = el.matches("button") ? el : el.querySelector('button[type="submit"]');
    button.disabled = true;
    ceremony()
      .then(function (answer) {
        go(answer.redirect || window.location.href);
      })
      .catch(function (error) {
        button.disabled = false;
        say(root, slot, error);
      });
  }

  function wireAdd(root, form) {
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      run(root, form, function () {
        var fields = form.elements;
        var asked = { password: fields.password.value, code: fields.code ? fields.code.value : "" };
        return post(form.dataset.optionsUrl, asked, root.dataset.failed)
          .then(function (options) {
            return navigator.credentials.create({ publicKey: creationOptions(options) });
          })
          .then(function (credential) {
            var sent = { credential: credentialJSON(credential), name: fields.name.value };
            return post(form.dataset.url, sent, root.dataset.failed);
          });
      });
    });
  }

  // A sign-in (or the admin's): the options, the passkey, its answer.
  function wireGet(root, button, extra) {
    button.addEventListener("click", function () {
      run(root, button, function () {
        return post(button.dataset.optionsUrl, {}, root.dataset.failed)
          .then(function (options) {
            return navigator.credentials.get({ publicKey: requestOptions(options) });
          })
          .then(function (credential) {
            var sent = Object.assign({ credential: credentialJSON(credential) }, extra());
            return post(button.dataset.url, sent, root.dataset.failed);
          });
      });
    });
  }

  // The sign-in form's Remember me and return page, when there is one.
  function signInChoices() {
    var remember = document.querySelector('input[name="remember_me"]');
    var back = document.querySelector('input[name="return_to"]');
    return { remember_me: Boolean(remember && remember.checked), return_to: back ? back.value : "" };
  }

  function init() {
    document.querySelectorAll("[data-passkeys]:not([data-passkeys-ready])").forEach(function (root) {
      root.setAttribute("data-passkeys-ready", "");
      root.querySelectorAll("[data-passkey-add]").forEach(function (form) {
        wireAdd(root, form);
      });
      root.querySelectorAll("[data-passkey-sign-in]").forEach(function (button) {
        wireGet(root, button, signInChoices);
      });
      root.querySelectorAll("[data-passkey-admin]").forEach(function (button) {
        wireGet(root, button, function () {
          return {};
        });
      });
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
  document.addEventListener("soli:load", init);
})();
