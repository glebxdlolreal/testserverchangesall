/**
 * Fragment beta: ONE-TAP login + wallet connect via Telegram OAuth ton:wallet scope
 * (docs/wallet/oauth-tonconnect-login.md). Loaded only for the client_dev pilot
 * together with telegram-login-beta.js and nacl-fast.min.js.
 *
 * Implements the dApp leg of TON Connect by hand (keypair, bridge SSE, NaCl box)
 * because the session is established server-side through the OAuth flow; the stock
 * tonconnect-ui flow stays untouched for non-beta users.
 */
var WalletBeta = {
  options: null,
  keypair: null,          // {publicKey: Uint8Array, secretKey: Uint8Array}
  walletPublicKey: null,  // hex string of the wallet's session key (from ConnectEvent)
  walletAccount: null,    // ton_addr item payload (account) or false
  eventSource: null,
  rpcCounter: 0,
  rpcWaiters: {},         // request id -> {resolve, reject}
  connectResolve: null,
  connectReject: null,

  KP_STORAGE_KEY: 'awl_keypair',
  SESSION_STORAGE_KEY: 'awl_session',

  _inited: false,

  init: function(options) {
    // options: {bot_id, bridge_url, oauth_login_nonce, address}
    this.options = options;
    this._loadKeypair();
    this._restoreSession();
    if (!this._inited) {
      this._inited = true;
      this._patchWallet();
      window.addEventListener('message', this._onWindowMessage.bind(this));
    }
  },

  canConnect: function() {
    return !!(this.options && window.nacl && window.Telegram && Telegram.Login);
  },

  isConnected: function() {
    return !!(this.walletPublicKey && this.walletAccount && this.walletAccount.address);
  },

  // ------- connect -------

  connect: function() {
    var self = this;
    if (!self.canConnect()) {
      return;
    }
    self._newKeypair();
    self.walletPublicKey = null;
    self.walletAccount = false;
    self._subscribeEvents();
    Telegram.Login.auth({
      client_id: self.options.bot_id,
      scope: 'openid profile ton:wallet telegram:bot_access',
      response_type: 'code',
      redirect_uri: location.origin + '/oauthCallback',
      nonce: self.options.oauth_login_nonce,
      tc_client_id: self._bytesToHex(self.keypair.publicKey)
    }, function() {
      // response_type=code: the result arrives via the /oauthCallback postMessage
    });
  },

  _onWindowMessage: function(e) {
    if (e.origin !== location.origin) {
      return;
    }
    var data = e.data;
    if (data && data.event === 'auction_wallet_oauth_code' && data.code) {
      this._finishLogin(data.code);
    }
  },

  _finishLogin: function(code) {
    var self = this;
    return new Promise(function(resolve, reject) {
      Aj.apiRequest('logIn', {
        auth: btoa(encodeURIComponent(JSON.stringify({
          code: code,
          redirect_uri: location.origin + '/oauthCallback'
        })))
      }, function(result) {
        if (result && result.ok) {
          location.reload();
          resolve(true);
        } else {
          showAlert('Authorization failed.');
          reject(new Error((result && result.error) || 'logIn failed'));
        }
      });
    });
  },

  // ------- bridge session -------

  _subscribeEvents: function() {
    var self = this;
    if (self.eventSource) {
      return;
    }
    var url = self.options.bridge_url + '/events?client_id=' + self._bytesToHex(self.keypair.publicKey);
    self.eventSource = new EventSource(url);
    self.eventSource.addEventListener('message', function(e) {
      var msg;
      try {
        msg = JSON.parse(e.data);
      } catch (err) {
        return;
      }
      if (!msg.from || !msg.message) {
        return;
      }
      self._onEncryptedEvent(msg.from, msg.message);
    });
  },

  _onEncryptedEvent: function(fromHex, messageB64) {
    var plaintext = this._decrypt(messageB64, fromHex);
    if (plaintext === false) {
      return;
    }
    var event;
    try {
      event = JSON.parse(plaintext);
    } catch (err) {
      return;
    }
    if (event.event === 'connect' && event.payload) {
      var items = event.payload.items || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].name === 'ton_addr') {
          this.walletAccount = {
            address: items[i].address,
            network: items[i].network,
            publicKey: items[i].publicKey,
            walletStateInit: items[i].walletStateInit
          };
        }
      }
      this.walletPublicKey = fromHex;
      this._saveSession();
    } else if (event.event === 'disconnect') {
      this.walletPublicKey = null;
      this.walletAccount = false;
      this._saveSession();
    } else if (event.id !== undefined && this.rpcWaiters[event.id]) {
      var waiter = this.rpcWaiters[event.id];
      delete this.rpcWaiters[event.id];
      if (event.error) {
        waiter.reject(event.error);
      } else {
        waiter.resolve(event.payload || {});
      }
    }
  },

  // ------- transactions -------

  sendTransaction: function(transaction) {
    var self = this;
    if (!self.isConnected()) {
      return Promise.reject(new Error('Wallet not connected'));
    }
    var id = String(++self.rpcCounter);
    var request = {
      method: 'sendTransaction',
      params: [JSON.stringify(transaction)],
      id: id
    };
    return new Promise(function(resolve, reject) {
      self.rpcWaiters[id] = {resolve: resolve, reject: reject};
      self._sendBridgeMessage(request, self.walletPublicKey, 'sendTransaction').catch(function(err) {
        delete self.rpcWaiters[id];
        reject(err);
      });
    });
  },

  disconnect: function() {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.walletPublicKey = null;
    this.walletAccount = false;
    this._saveSession();
  },

  _sendBridgeMessage: function(payload, toHex, topic) {
    var self = this;
    var encrypted = self._encrypt(JSON.stringify(payload), toHex);
    var url = self.options.bridge_url + '/message'
      + '?client_id=' + self._bytesToHex(self.keypair.publicKey)
      + '&to=' + toHex
      + '&ttl=300'
      + (topic ? '&topic=' + encodeURIComponent(topic) : '');
    return fetch(url, {
      method: 'POST',
      headers: {'Content-Type': 'text/plain'},
      body: self._bytesToB64(encrypted)
    }).then(function(response) {
      if (!response.ok) {
        throw new Error('Bridge send failed: ' + response.status);
      }
    });
  },

  // ------- crypto (taken from tonconnect SessionCrypto, byte-compatible) -------

  _encrypt: function(plaintext, receiverPubHex) {
    var nonce = window.nacl.randomBytes(24);
    var data = new TextEncoder().encode(plaintext);
    var box = window.nacl.box(data, nonce, this._hexToBytes(receiverPubHex), this.keypair.secretKey);
    var out = new Uint8Array(nonce.length + box.length);
    out.set(nonce, 0);
    out.set(box, nonce.length);
    return out;
  },

  _decrypt: function(messageB64, senderPubHex) {
    var data = this._b64ToBytes(messageB64);
    if (data.length <= 24) {
      return false;
    }
    var nonce = data.slice(0, 24);
    var box = data.slice(24);
    var opened = window.nacl.box.open(box, nonce, this._hexToBytes(senderPubHex), this.keypair.secretKey);
    if (!opened) {
      return false;
    }
    return new TextDecoder().decode(opened);
  },

  // ------- keypair -------

  _newKeypair: function() {
    var self = this;
    self.keypair = window.nacl.box.keyPair();
    try {
      window.localStorage.setItem(self.KP_STORAGE_KEY, JSON.stringify({
        publicKey: self._bytesToHex(self.keypair.publicKey),
        secretKey: self._bytesToHex(self.keypair.secretKey)
      }));
    } catch (err) {}
  },

  _loadKeypair: function() {
    var self = this;
    if (self.keypair) {
      return;
    }
    var stored = false;
    try {
      stored = JSON.parse(window.localStorage.getItem(self.KP_STORAGE_KEY));
    } catch (err) {}
    if (stored && stored.publicKey && stored.secretKey &&
        stored.publicKey.length === 64 && stored.secretKey.length === 128) {
      self.keypair = window.nacl.box.keyPair.fromSecretKey(self._hexToBytes(stored.secretKey));
    } else {
      self._newKeypair();
    }
  },

  // ------- session persistence -------

  _saveSession: function() {
    var self = this;
    try {
      if (self.isConnected()) {
        window.localStorage.setItem(self.SESSION_STORAGE_KEY, JSON.stringify({
          walletPublicKey: self.walletPublicKey,
          account: self.walletAccount
        }));
      } else {
        window.localStorage.removeItem(self.SESSION_STORAGE_KEY);
      }
    } catch (err) {}
  },

  _restoreSession: function() {
    var self = this;
    var stored = false;
    try {
      stored = JSON.parse(window.localStorage.getItem(self.SESSION_STORAGE_KEY));
    } catch (err) {}
    if (!stored || !stored.walletPublicKey || !stored.account || !stored.account.address) {
      return;
    }
    var page_address = (self.options.address || '').toLowerCase();
    if (page_address &&
        String(stored.account.address).toLowerCase() !== page_address) {
      window.localStorage.removeItem(self.SESSION_STORAGE_KEY);
      return;
    }
    self.walletPublicKey = stored.walletPublicKey;
    self.walletAccount = stored.account;
    self._subscribeEvents();
  },

  // ------- Wallet monkey-patching (beta only) -------

  _patchWallet: function() {
    var self = this;

    var origETonAuth = Wallet.eTonAuth;
    Wallet.eTonAuth = function(e) {
      if (self.canConnect() && !self.isConnected()) {
        e.stopImmediatePropagation();
        e.preventDefault();
        self.connect();
        return false;
      }
      return origETonAuth.call(Wallet, e);
    };

    var origSendTransaction = Wallet.sendTransaction;
    Wallet.sendTransaction = function(options) {
      if (!self.isConnected()) {
        return origSendTransaction.call(Wallet, options);
      }
      var runTx = function(data) {
        self.sendTransaction(data.transaction).then(function(txResult) {
          options.onConfirm && options.onConfirm(true);
          if (data.confirm_method) {
            var params = $.extend({
              account: JSON.stringify(self.walletAccount),
              device: JSON.stringify(self.walletDevice || {}),
              boc: txResult.result
            }, data.confirm_params);
            Aj.apiRequest(data.confirm_method, params);
          }
        }).catch(function(err) {
          console.error('[WalletBeta] transaction failed', err);
        });
      };
      if (options.request) {
        var req = options.request;
        Aj.apiRequest(req.method, req.params, function(result) {
          if (result.need_verify) {
            return Verify.showPopup(result, function() {
              Wallet.sendTransaction(options);
            });
          }
          if (result.error) {
            return showAlert(result.error);
          }
          runTx(result);
        });
      } else if (options.transaction) {
        runTx(options);
      }
    };
  },

  // ------- small utils -------

  _hexToBytes: function(hex) {
    var out = new Uint8Array(hex.length / 2);
    for (var i = 0; i < out.length; i++) {
      out[i] = parseInt(hex.substr(i * 2, 2), 16);
    }
    return out;
  },

  _bytesToHex: function(bytes) {
    var hex = '';
    for (var i = 0; i < bytes.length; i++) {
      hex += (bytes[i] >> 4).toString(16) + (bytes[i] & 15).toString(16);
    }
    return hex;
  },

  _bytesToB64: function(bytes) {
    var str = '';
    for (var i = 0; i < bytes.length; i++) {
      str += String.fromCharCode(bytes[i]);
    }
    return btoa(str);
  },

  _b64ToBytes: function(b64) {
    var str = atob(b64);
    var out = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) {
      out[i] = str.charCodeAt(i);
    }
    return out;
  }
};
