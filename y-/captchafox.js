var CaptchaFox = {
  options: {
    url: '',
    requestHash: ''
  },
  configure: function(options) {
    CaptchaFox.options = $.extend({}, CaptchaFox.options, options || {});
  },
  stateFor: function(owner, control) {
    var $owner = $(owner);
    if (!$owner.length ||
        !$.contains(document, $owner[0]) ||
        $owner.attr('data-dialog-retired') === '1') {
      return false;
    }
    var state = $owner.data('captchaFoxState');
    if (state) {
      return state;
    }
    var $control = $(control);
    if (!$control.length) {
      return false;
    }
    state = {
      owner: $owner,
      control: $control,
      widget: false,
      active: true,
      timer: false,
      resumeStarted: false,
      token: '',
      pendingAttempts: 0,
      errorAttempts: 0
    };
    $owner.data('captchaFoxState', state);
    return state;
  },
  isActive: function(state) {
    return !!(state &&
      state.active &&
      state.owner &&
      state.owner.length &&
      $.contains(document, state.owner[0]) &&
      state.owner.data('captchaFoxState') === state &&
      state.owner.attr('data-dialog-retired') !== '1');
  },
  stopTimer: function(state) {
    if (state.timer !== false) {
      clearTimeout(state.timer);
      state.timer = false;
    }
  },
  retire: function(state) {
    if (!state) {
      return;
    }
    state.active = false;
    CaptchaFox.stopTimer(state);
  },
  complete: function(state) {
    if (!CaptchaFox.isActive(state)) {
      return;
    }
    state.control.prop('disabled', false).removeClass('disabled');
    state.control.find('.radio').prop('disabled', false);
    CaptchaFox.stopTimer(state);
    state.active = false;
  },
  resume: function(state) {
    if (!CaptchaFox.isActive(state) || state.resumeStarted) {
      return false;
    }
    state.resumeStarted = true;
    CaptchaFox.request(state);
    return false;
  },
  onSuccess: function(state, token) {
    if (!CaptchaFox.isActive(state) ||
        (state.resumeStarted && state.token === token)) {
      return false;
    }
    CaptchaFox.stopTimer(state);
    state.resumeStarted = true;
    state.token = token;
    state.pendingAttempts = 0;
    state.errorAttempts = 0;
    CaptchaFox.request(state);
    return false;
  },
  schedule: function(state, delay) {
    if (!CaptchaFox.isActive(state)) {
      return false;
    }
    CaptchaFox.stopTimer(state);
    var token = state.token;
    state.timer = setTimeout(function() {
      state.timer = false;
      if (!CaptchaFox.isActive(state) || state.token !== token) {
        return;
      }
      CaptchaFox.request(state);
    }, delay);
    return false;
  },
  request: function(state) {
    if (!CaptchaFox.isActive(state)) {
      return false;
    }
    CaptchaFox.stopTimer(state);
    var token = state.token;
    return $.ajax(CaptchaFox.options.url, {
      type: 'POST',
      data: {token: token, hash: CaptchaFox.options.requestHash || ''},
      dataType: 'json',
      xhrFields: {
        withCredentials: true
      },
      success: function(result) {
        if (!CaptchaFox.isActive(state) || state.token !== token) {
          return;
        }
        if (result.error) {
          CaptchaFox.retire(state);
          return showConfirm(result.error, function() {
            location.reload();
          }, 'Reload');
        }
        if (result.pending) {
          if (++state.pendingAttempts >= 600) {
            CaptchaFox.retire(state);
            return showAlert('Captcha verification is taking too long. Please reload the page.');
          }
          return CaptchaFox.schedule(state, 200);
        }
        CaptchaFox.complete(state);
      },
      error: function() {
        if (!CaptchaFox.isActive(state) || state.token !== token) {
          return;
        }
        if (++state.errorAttempts >= 24) {
          CaptchaFox.retire(state);
          return showAlert('Captcha verification is taking too long. Please reload the page.');
        }
        CaptchaFox.schedule(state, 500);
      }
    });
  },
  render: function(root) {
    var $root = $(root || document);
    $root.find('.bt-comment[data-dialog-retired="1"]').each(function() {
      var state = $(this).data('captchaFoxState');
      if (state) {
        CaptchaFox.retire(state);
      }
    });
    $root.find('[data-cfox-pending-render]').each(function() {
      var el = $(this);
      var $owner = el.closest('.bt-comment');
      if (!$owner.length ||
          !$.contains(document, $owner[0]) ||
          $owner.attr('data-dialog-retired') === '1') {
        return;
      }
      var state = CaptchaFox.stateFor($owner, $owner.find('.js-cfox-controlled'));
      if (!CaptchaFox.isActive(state)) {
        return;
      }
      state.widget = el;
      if (el.attr('data-cfox-resume') === '1') {
        CaptchaFox.resume(state);
      }
      if (typeof captchafox === 'undefined') {
        return;
      }
      if (el.children().length > 0) {
        el.removeAttr('data-cfox-pending-render');
        return;
      }
      captchafox.render(this, {
        sitekey: el.attr('data-sitekey'),
        theme: el.attr('data-theme') || 'light',
        onVerify: function(token) {
          CaptchaFox.onSuccess(state, token);
        }
      });
      el.removeAttr('data-cfox-pending-render');
    });
  }
};
