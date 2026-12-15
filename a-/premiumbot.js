window.PremiumApp = window.PremiumApp || (function() {
  'use strict';

  var POLL_INTERVAL = 1500;
  var POLL_TIMEOUT = 120000;
  var INVOICE_TIMEOUT = 600000;

  var PICKER_QUIET = 4000;
  var INVOICE_GRACE = 2000;
  var PRICE_STEPS = ['', 'price-sides', 'price-type', 'price-lines'];

  var FIT_SLACK = 0.01;

  var TEXTS = {
    'pay-failed': 'Payment didn’t go through. Try again or use another card.',
    'pay-open': 'Couldn’t start the payment. Try again.',
    'picker-failed': 'Couldn’t open the list. Try again.',
    'bot-title': 'Continue in {bot}',
    'bot-text': 'Send {command} to {bot} to use this flow in the existing bot chat.',
    'bot-open': 'Open {bot}'
  };
  var picker = null;
  var pickerSequence = 0;
  var silentPicker = false;
  var invoice = null;
  var unanswered = {};
  var pageToken = 0;
  var visits = 0;
  var mainButtonHandler = null;
  var resultBar = null;
  var ctaCopy = null;
  var pageColors = null;
  var colorFrame = 0;
  var colorTimer = 0;
  var colorSent = 0;
  var pageScroll = 0;
  var stageWatch = null;
  var toastTimer = 0;
  var liveTimer = 0;
  var pressed = null;
  var bound = [];

  function webApp() {
    return window.Telegram && window.Telegram.WebApp;
  }

  function on(element, eventName, handler, capture) {
    if (!element) {
      return;
    }
    element.addEventListener(eventName, handler, !!capture);
    bound.push([element, eventName, handler, !!capture]);
  }

  function bind(selector, eventName, handler) {
    var elements = document.querySelectorAll(selector);
    for (var i = 0; i < elements.length; i++) {
      on(elements[i], eventName, handler);
    }
  }

  function unbindAll() {
    for (var i = 0; i < bound.length; i++) {
      bound[i][0].removeEventListener(bound[i][1], bound[i][2], bound[i][3]);
    }
    bound = [];
  }

  function scriptText(name, values) {
    var screen = document.querySelector('.screen');
    var result = (screen && screen.getAttribute('data-t-' + name)) || TEXTS[name];
    for (var key in values) {
      result = result.split('{' + key + '}').join(values[key]);
    }
    return result;
  }

  function applyBridgeClasses() {
    var app = webApp();
    var root = document.documentElement;
    if (!app) {
      return;
    }

    root.classList.add('theme-dark');
    root.classList.remove('theme-light');
    var stages = document.querySelectorAll('.fx-light__stage, .fx-stage');
    for (var i = 0; i < stages.length; i++) {
      stages[i].classList.add('fx-stage--dark');
    }
    var platform = app.platform || '';
    root.classList.remove('platform-ios', 'platform-android', 'platform-desktop');
    if (platform === 'ios') {
      root.classList.add('platform-ios');
    } else if (platform === 'android' || platform === 'android_x') {
      root.classList.add('platform-android');
    } else if (platform) {
      root.classList.add('platform-desktop');
    }
    matchPageColors();
  }

  function toHex(color) {
    var parts = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(color);
    var scale = 1;
    if (!parts) {

      parts = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(color);
      scale = 255;
    }
    if (!parts) {
      return '';
    }
    var hex = '#';
    for (var i = 1; i <= 3; i++) {
      var value = Math.max(0, Math.min(255, Math.round(parseFloat(parts[i]) * scale)));
      hex += (value < 16 ? '0' : '') + value.toString(16);
    }
    return hex;
  }

  function cssColor(element, property) {
    var probe = document.createElement('i');
    probe.style.color = 'var(' + property + ')';
    element.appendChild(probe);
    var color = getComputedStyle(probe).color;
    var inherited = getComputedStyle(element).color;
    element.removeChild(probe);
    return color === inherited ? '' : toHex(color);
  }

  function mixHex(from, to, amount) {
    var hex = '#';
    for (var i = 1; i < 7; i += 2) {
      var start = parseInt(from.substr(i, 2), 16);
      var value = Math.round(start + (parseInt(to.substr(i, 2), 16) - start) * amount);
      hex += (value < 16 ? '0' : '') + value.toString(16);
    }
    return hex;
  }

  function matchPageColors() {
    var app = webApp();
    var screen = document.querySelector('.screen');
    if (!app || !screen) {
      return;
    }

    var stage = document.querySelector('.fx-light__stage, .fx-stage');
    var page = cssColor(stage || screen, '--page');
    if (!page) {
      return;
    }
    pageColors = {
      page: page,
      top: (stage && cssColor(stage, '--fx-top')) || page,
      stage: stage,
      height: stage ? stage.offsetHeight : 0,
      header: ''
    };

    pageScroll = window.pageYOffset || 0;
    if (stageWatch) {
      stageWatch.disconnect();
      stageWatch = null;
    }
    if (stage && typeof ResizeObserver === 'function') {
      stageWatch = new ResizeObserver(function() {
        if (pageColors && pageColors.stage === stage) {
          pageColors.height = stage.offsetHeight;
        }
      });
      stageWatch.observe(stage);
    }
    try {
      app.setBackgroundColor(page);
      if (app.setBottomBarColor && app.isVersionAtLeast('7.10')) {
        app.setBottomBarColor(page);
      }
    } catch (error) {}
    matchHeaderColor();
  }

  var HEADER_GAP_MS = 200;

  function matchHeaderColor() {
    var app = webApp();
    colorFrame = 0;
    if (!app || !pageColors || !app.setHeaderColor) {
      return;
    }
    var height = pageColors.height;
    var passed = app.isFullscreen ? 0 : height > 0 ? Math.max(0, Math.min(1, pageScroll / height)) : 1;
    var color = mixHex(pageColors.top, pageColors.page, passed);
    if (color === pageColors.header) {
      return;
    }

    var wait = pageColors.header ? colorSent + HEADER_GAP_MS - Date.now() : 0;
    if (wait > 0) {
      if (!colorTimer) {
        colorTimer = setTimeout(function() {
          colorTimer = 0;
          matchHeaderColor();
        }, wait);
      }
      return;
    }
    colorSent = Date.now();
    pageColors.header = color;
    try {

      app.setHeaderColor(app.isVersionAtLeast('6.9') ? color : 'bg_color');
    } catch (error) {}
  }

  function onPageScroll() {
    pageScroll = window.pageYOffset || 0;
    if (!colorFrame) {
      colorFrame = requestAnimationFrame(matchHeaderColor);
    }
    piecesSoon();
  }

  function showMessage(message, isError) {
    var region = document.querySelector('.toast-region');
    var live = document.getElementById('pm-live');
    clearMessage();
    if (region) {
      var toast = document.createElement('div');
      toast.className = 'toast';
      toast.textContent = message;
      region.appendChild(toast);
      toastTimer = setTimeout(function() {
        toast.classList.add('is-leaving');
        toastTimer = setTimeout(function() {
          if (toast.parentNode) {
            toast.parentNode.removeChild(toast);
          }
        }, 220);
      }, 3400);
    }
    if (live) {

      liveTimer = setTimeout(function() {
        live.textContent = message;
      }, 50);
    }
    if (isError) {
      hapticNotify('error');
    }
  }

  function clearMessage() {
    var region = document.querySelector('.toast-region');
    var live = document.getElementById('pm-live');
    clearTimeout(toastTimer);
    clearTimeout(liveTimer);
    if (region) {
      while (region.firstChild) {
        region.removeChild(region.firstChild);
      }
    }
    if (live) {
      live.textContent = '';
    }
  }

  function iconUrl(name) {
    var sample = document.querySelector('.icon[data-icon][style*="--icon"]');
    var value = sample ? sample.style.getPropertyValue('--icon') : '';
    return value ? value.replace(/[^\/'"()]+\.svg/, name + '.svg') : 'url("/img/premiumbot/' + name + '.svg")';
  }

  function showBanner(message) {
    var slot = document.querySelector('.screen-banner');
    if (!slot) {
      return false;
    }
    while (slot.firstChild) {
      slot.removeChild(slot.firstChild);
    }
    if (!message) {
      return true;
    }
    var stage = slot.parentNode.querySelector('.fx-stage');
    var sheet = slot.parentNode.querySelector('.fx-stage ~ .fx-sheet');
    if (sheet) {
      sheet.insertBefore(slot, sheet.firstChild);
    } else if (stage) {
      stage.parentNode.insertBefore(slot, stage.nextSibling);
    }
    var banner = document.createElement('div');
    banner.className = 'banner banner--error island';
    banner.setAttribute('role', 'alert');
    var mark = document.createElement('span');
    mark.className = 'banner-mark';
    var icon = document.createElement('span');
    icon.className = 'icon banner-icon';
    icon.setAttribute('data-icon', 'ui-warning');
    icon.setAttribute('aria-hidden', 'true');
    icon.style.setProperty('--icon', iconUrl('ui-warning'));
    var body = document.createElement('span');
    body.className = 'banner-body';
    var line = document.createElement('span');
    line.className = 'banner-text';
    line.textContent = message;
    mark.appendChild(icon);
    body.appendChild(line);
    banner.appendChild(mark);
    banner.appendChild(body);
    slot.appendChild(banner);

    var box = banner.getBoundingClientRect();
    var top = box.top + window.pageYOffset;
    var target = top + box.height <= window.innerHeight ? 0 : Math.max(0, top - 16);
    if (target === 0 ? window.pageYOffset > 0 : box.top < 0 || box.bottom > window.innerHeight) {
      window.scrollTo({top: target, behavior: reducedMotion() ? 'auto' : 'smooth'});
    }
    return true;
  }

  function haptic(method, value) {
    var app = webApp();
    if (app && app.HapticFeedback && app.isVersionAtLeast('6.1')) {
      try {
        app.HapticFeedback[method](value);
      } catch (error) {}
    }
  }

  function hapticSelection() {
    haptic('selectionChanged');
  }

  function hapticNotify(type) {
    haptic('notificationOccurred', type);
  }

  function onTapHaptic(event) {
    var target = event.target && event.target.closest ? event.target.closest('[data-haptic], button, a[href], .is-tappable') : null;
    if (!target || target.tagName === 'LABEL' ||
        target.getAttribute('aria-disabled') === 'true' || target.getAttribute('aria-busy') === 'true') {
      return;
    }
    var kind = target.getAttribute('data-haptic') || (target.classList.contains('js-cta') ? 'medium' : 'light');
    if (kind === 'selection') {
      hapticSelection();
    } else if (kind !== 'none') {
      haptic('impactOccurred', kind);
    }
  }

  function onLinkClick(event) {
    var app = webApp();
    var link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    if (!app || !link || event.defaultPrevented || link.host === window.location.host || !/^https?:$/.test(link.protocol)) {
      return;
    }
    try {
      if (/^(t|telegram)\.me$/.test(link.hostname)) {
        app.openTelegramLink(link.href);
      } else {
        app.openLink(link.href);
      }
      event.preventDefault();
    } catch (error) {}
  }

  function mainButtonAvailable() {
    var app = webApp();
    return !!(app && app.MainButton && app.isVersionAtLeast && app.isVersionAtLeast('6.0'));
  }

  function hideMainButton() {
    var app = webApp();
    if (app && app.MainButton) {
      if (mainButtonHandler) {
        app.MainButton.offClick(mainButtonHandler);
      }
      app.MainButton.hide();
    }
    mainButtonHandler = null;
    if (resultBar && resultBar.parentNode) {
      resultBar.parentNode.removeChild(resultBar);
    }
    resultBar = null;
  }

  function ctaButton() {
    return document.getElementById('pm-cta');
  }

  function ctaCurrentUrl() {
    var button = ctaButton();
    return button ? button.getAttribute('data-invoice-url') : '';
  }

  function ctaLabel(button) {
    return button.querySelector('.cta-label') || button;
  }

  function ctaFit() {
    var button = ctaButton();
    if (!button || !ctaCopy) {
      return;
    }
    var label = ctaLabel(button);
    label.textContent = ctaCopy.text;
    if (ctaCopy.short && label.scrollWidth > label.clientWidth) {
      label.textContent = ctaCopy.short;
    }
  }

  function ctaUpdate(text, url, shortText) {
    var button = ctaButton();
    if (!button) {
      return;
    }
    if (text) {
      ctaCopy = {text: text, short: shortText || ''};
      ctaFit();
    }
    if (url) {
      button.setAttribute('data-invoice-url', url);
    }
    button.setAttribute('aria-disabled', ctaCurrentUrl() ? 'false' : 'true');
  }

  function ctaInit() {
    var button = ctaButton();
    if (!button) {
      return false;
    }
    button.setAttribute('aria-disabled', ctaCurrentUrl() ? 'false' : 'true');

    button.classList.add('is-lit');
    return true;
  }

  function resultButtonInit() {

    var pathname = window.PMA_RESULT_PATH || window.location.pathname;
    if (pathname.indexOf('/premiumbot/result/') !== 0) {
      return;
    }
    var result = document.querySelector('.result-screen');
    var label = (result && result.getAttribute('data-done-text')) || 'Done';
    var done = function() {
      openPage('/premiumbot');
    };

    if (mainButtonAvailable()) {
      webApp().MainButton.hide();
    }
    if (result) {
      resultBar = document.createElement('div');
      resultBar.className = 'cta-bar';
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'cta-button cta-button--premium fx-press';
      var content = document.createElement('span');
      content.className = 'cta-content';
      var line = document.createElement('span');
      line.className = 'cta-line';
      var face = document.createElement('span');
      face.className = 'cta-label';
      face.textContent = label;
      line.appendChild(face);
      content.appendChild(line);
      button.appendChild(content);
      button.addEventListener('click', done, false);
      resultBar.appendChild(button);
      result.appendChild(resultBar);
    }
  }

  function setButtonBusy(button, busy) {
    if (!button) {
      return;
    }

    button.setAttribute('aria-busy', busy ? 'true' : 'false');
    button.classList.toggle('is-busy', !!busy);
    var trail = button.classList.contains('cell') ? button.querySelector('.cell-trail') : null;
    if (!trail) {
      return;
    }

    var spinner = trail.querySelector('.cell-busy');
    if (!spinner && busy) {
      spinner = document.createElement('span');
      spinner.className = 'cell-busy';
      spinner.setAttribute('aria-hidden', 'true');
      trail.appendChild(spinner);
    }
    if (spinner) {
      spinner.hidden = !busy;
    }
    var rest = trail.querySelectorAll('.cell-value, .cell-chevron');
    for (var i = 0; i < rest.length; i++) {
      rest[i].hidden = !!busy;
    }
  }

  function invoiceButton(url) {
    var buttons = document.querySelectorAll('.js-invoice');
    for (var i = 0; i < buttons.length; i++) {
      if (buttons[i].getAttribute('data-invoice-url') === url) {
        return buttons[i];
      }
    }
    return null;
  }

  function closingConfirmation(enabled) {
    var app = webApp();
    if (app && app.enableClosingConfirmation && app.isVersionAtLeast('6.2')) {
      try {
        if (enabled) {
          app.enableClosingConfirmation();
        } else {
          app.disableClosingConfirmation();
        }
      } catch (error) {}
    }
  }

  function releaseInvoice() {
    if (!invoice) {
      return;
    }
    clearTimeout(invoice.timer);
    document.removeEventListener('pointerdown', noteInvoiceTap, true);
    setButtonBusy(invoice.button, false);
    closingConfirmation(false);
    invoice = null;
  }

  function giveUpInvoice() {
    if (invoice) {
      unanswered[invoice.url] = true;
      releaseInvoice();
    }
  }

  function noteInvoiceTap() {
    if (invoice && Date.now() - invoice.openedAt >= INVOICE_GRACE) {
      giveUpInvoice();
    }
  }

  function invoiceFallback(button) {
    var app = webApp();
    var link = button ? button.getAttribute('data-fallback-url') : '';
    if (!app || !link) {
      return false;
    }
    app.openTelegramLink(link);
    return true;
  }

  // Funnel telemetry, best effort: it never blocks or disturbs the payment flow.
  function logInvoice(flow, status) {
    if (!window.Aj || !Aj.apiRequest) {
      return;
    }
    try {
      Aj.apiRequest('logInvoice', {flow: flow, status: status}, function() {});
    } catch (error) {}
  }

  var curAllowsToWritePM = null;
  var writeAccessPromise = false;
  var writeAccessTimer = 0;
  var WRITE_ACCESS_TIMEOUT_MS = 60000;

  function getAllowsToWritePM() {
    if (curAllowsToWritePM === null) {
      var app = webApp();
      curAllowsToWritePM = app && app.initDataUnsafe && app.initDataUnsafe.user
        ? !!app.initDataUnsafe.user.allows_write_to_pm
        : false;
    }
    return curAllowsToWritePM;
  }

  function finishWriteAccess(resolve, granted) {
    if (writeAccessTimer) {
      clearTimeout(writeAccessTimer);
      writeAccessTimer = 0;
    }
    writeAccessPromise = false;
    resolve(!!granted);
  }

  function requestToWritePM() {
    var app = webApp();
    if (!app || getAllowsToWritePM()) {
      return Promise.resolve(true);
    }
    if (writeAccessPromise) {
      return writeAccessPromise;
    }
    if (!app.isVersionAtLeast('6.9') || typeof app.requestWriteAccess !== 'function') {
      return Promise.resolve(false);
    }
    writeAccessPromise = new Promise(function(resolve) {
      writeAccessTimer = setTimeout(function() {
        finishWriteAccess(resolve, false);
      }, WRITE_ACCESS_TIMEOUT_MS);
      try {
        app.requestWriteAccess(function(granted) {
          if (granted) {
            curAllowsToWritePM = true;
          }
          finishWriteAccess(resolve, granted);
        });
      } catch (error) {
        finishWriteAccess(resolve, false);
      }
    });
    return writeAccessPromise;
  }

  function openInvoice(url, resultFlow, button) {
    var app = webApp();
    if (!app || !url) {
      return;
    }
    var flow = resultFlow || inferResultFlow();
    if (!app.isVersionAtLeast('6.1') || unanswered[url]) {
      logInvoice(flow, 'open');
      app.openTelegramLink(url);
      return;
    }
    if (!getAllowsToWritePM()) {
      if (!app.isVersionAtLeast('6.9') || typeof app.requestWriteAccess !== 'function') {
        logInvoice(flow, 'open');
        app.openTelegramLink(url);
        return;
      }
      requestToWritePM().then(function(granted) {
        if (granted) {
          openInvoice(url, resultFlow, button);
        } else if (!invoiceFallback(button)) {
          showBanner(scriptText('pm-required'));
        }
      });
      return;
    }
    if (invoice) {
      if (invoice.url === url) {
        return;
      }
      giveUpInvoice();
    }
    var current = {
      url: url,
      button: button || invoiceButton(url),
      openedAt: Date.now(),
      page: pageToken,
      timer: setTimeout(giveUpInvoice, INVOICE_TIMEOUT)
    };
    invoice = current;
    setButtonBusy(current.button, true);
    clearMessage();
    showBanner('');
    closingConfirmation(true);
    if (app.platform === 'ios') {
      document.addEventListener('pointerdown', noteInvoiceTap, true);
    }
    logInvoice(flow, 'open');
    try {
      app.openInvoice(url, function(status) {
        delete unanswered[url];
        if (invoice === current) {
          releaseInvoice();
        }

        if (current.page !== pageToken) {
          return;
        }

        if (status !== 'paid' && status !== 'failed' && status !== 'cancelled') {
          status = 'pending';
        }
        logInvoice(flow, status);
        if (status === 'paid') {
          hapticNotify('success');
          openPage('/premiumbot/result/paid/' + (resultFlow || 'premium'));
        } else if (status === 'pending') {
          openPage('/premiumbot/result/pending/' + (resultFlow || 'premium'));
        } else if (status === 'failed') {
          hapticNotify('error');
          if (!invoiceFallback(current.button) && !showBanner(scriptText('pay-failed'))) {
            showMessage(scriptText('pay-failed'), false);
          }
        }
      });
    } catch (error) {
      releaseInvoice();
      if (!invoiceFallback(current.button)) {
        showMessage(scriptText('pay-open'), true);
      }
    }
  }

  function planApply(input) {
    var url = input.getAttribute('data-invoice-url');
    var text = input.getAttribute('data-cta-text');
    if (url && text) {
      ctaUpdate(text, url, input.getAttribute('data-cta-short'));
    }
  }

  function planSync() {
    var input = document.querySelector('.js-plan-option:checked');
    if (input) {
      planApply(input);
    }
  }

  function giveawayActive() {
    var both = document.querySelector('[data-prize-both]');
    return both ? both.querySelector('.gw-prize[data-prize="' + both.getAttribute('data-prize-both') + '"]') : null;
  }

  function giveawayMatrix() {
    var active = giveawayActive();
    if (active) {
      return active.querySelector('.js-gw-matrix');
    }
    return document.querySelector('.js-gw-matrix');
  }

  function giveawayOptions() {
    var matrix = giveawayMatrix();
    if (!matrix) {
      return [];
    }
    var nodes = matrix.querySelectorAll('.js-gw-option');
    var records = [];
    for (var i = 0; i < nodes.length; i++) {
      records.push({
        months: nodes[i].getAttribute('data-months'),
        stars: nodes[i].getAttribute('data-stars'),
        users: nodes[i].getAttribute('data-users'),
        boosts: nodes[i].getAttribute('data-boosts'),
        price: nodes[i].getAttribute('data-price'),
        ctaText: nodes[i].getAttribute('data-cta-text'),
        footerText: nodes[i].getAttribute('data-footer-text'),
        url: nodes[i].getAttribute('data-invoice-url')
      });
    }
    return records;
  }

  function giveawayChecked(name) {
    var scope = giveawayActive() || document;
    var input = scope.querySelector('.js-gw-' + name + ':checked');
    return input ? input.value : '';
  }

  function giveawayUsersFor(records, flow, dur) {
    var users = {};
    for (var i = 0; i < records.length; i++) {
      var durValue = flow === 'premium' ? records[i].months : records[i].stars;
      if (durValue === dur) {
        users[records[i].users] = records[i];
      }
    }
    return users;
  }

  function giveawayUsersChoice(offered, inputs, current) {
    var choice = '';
    for (var i = 0; i < inputs.length; i++) {
      var value = inputs[i].value;
      if (offered[value]) {
        if (value === current) {
          return value;
        }
        if (!choice || inputs[i].defaultChecked) {
          choice = value;
        }
      }
    }
    return choice;
  }

  function giveawayFill(template, record) {
    var text = template;
    if (record) {
      text = text.split('{users}').join(record.users)
        .split('{boosts}').join(record.boosts)
        .split('{price}').join(rightToLeft(document.documentElement) ? isolateFigures(record.price) : record.price)
        .split('{stars}').join(record.stars);
    }
    return text;
  }

  function giveawayTemplate(matrix, name, record) {
    var template = matrix.getAttribute('data-tpl-' + name) || '';
    if (!record || !/\{(users|boosts|stars)\*\}/.test(template)) {
      return template;
    }
    var app = webApp();
    var user = app && app.initDataUnsafe ? app.initDataUnsafe.user : null;
    var lang = document.documentElement.lang || (user && user.language_code) || 'en';
    var rules = null;
    try {
      rules = lang && window.Intl && Intl.PluralRules ? new Intl.PluralRules(lang) : null;
    } catch (error) {}
    return template.replace(/\{(users|boosts|stars)\*\}/g, function(token, count) {
      var number = parseInt(String(record[count]).replace(/\D/g, ''), 10);
      var category = rules && !isNaN(number) ? rules.select(number) : 'other';
      return matrix.getAttribute('data-tpl-n-' + count + '-' + category) ||
        matrix.getAttribute('data-tpl-n-' + count + '-other') || '{' + count + '}';
    });
  }

  function giveawayNumber(value, inputs) {
    var group = '';
    for (var i = 0; i < inputs.length && !group; i++) {
      var label = inputs[i].closest('label');
      var title = label ? label.querySelector('.cell-title') : null;
      var match = title ? /\d(\D)\d{3}(?!\d)/.exec(title.textContent) : null;
      group = match ? match[1] : '';
    }
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, group);
  }

  function giveawayWrite(nodes, text) {
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].textContent = text;
    }
  }

  function giveawayUpdate() {
    var matrix = giveawayMatrix();
    if (!matrix) {
      return;
    }
    var flow = matrix.getAttribute('data-flow') || 'premium';
    var records = giveawayOptions();
    var scope = giveawayActive() || document;
    var durInputs = scope.querySelectorAll('.js-gw-dur');
    var userInputs = scope.querySelectorAll('.js-gw-users');
    var i;
    if (!giveawayChecked('dur') && durInputs.length) {
      durInputs[0].checked = true;
    }

    var offered = giveawayUsersFor(records, flow, giveawayChecked('dur'));
    var users = giveawayUsersChoice(offered, userInputs, giveawayChecked('users'));
    var choices = 0;
    for (i = 0; i < userInputs.length; i++) {
      var has = !!offered[userInputs[i].value];
      var chip = userInputs[i].closest('label');
      if (chip) {
        chip.hidden = !has;
      }
      userInputs[i].disabled = !has;
      userInputs[i].checked = userInputs[i].value === users;
      choices += has ? 1 : 0;
    }

    var single = choices < 2;
    var chipRow = userInputs.length ? userInputs[0].closest('.chips') : null;
    if (chipRow) {
      chipRow.style.display = single ? 'none' : '';
    }
    for (i = 0; i < durInputs.length; i++) {
      var value = durInputs[i].value;

      var rowOffered = giveawayUsersFor(records, flow, value);
      var record = rowOffered[giveawayUsersChoice(rowOffered, userInputs, users)];
      giveawayWrite(scope.querySelectorAll('.js-gw-dur-price[data-dur="' + value + '"]'), record ? record.price : '');
      giveawayWrite(scope.querySelectorAll('.js-gw-dur-boosts[data-dur="' + value + '"]'), record ? giveawayFill(giveawayTemplate(matrix, 'boosts', record), record) : '');
    }
    var picked = offered[users];
    var footer = scope.querySelector('.js-gw-footer');
    if (footer) {
      var line = picked ? picked.footerText || giveawayFill(giveawayTemplate(matrix, 'footer', picked), picked) : '';
      var each = picked ? matrix.getAttribute('data-tpl-each') : '';
      var share = each ? Math.floor(picked.stars / picked.users) : 0;
      var shareText = share > 0 ? giveawayTemplate(matrix, 'each', {stars: share}).split('{stars}').join(giveawayNumber(share, durInputs)) : '';
      giveawayFixedRow(chipRow ? chipRow.parentNode : null, single ? line : '', shareText);
      footer.textContent = single ? '' : line + (shareText ? ' · ' + shareText : '');
      footer.hidden = single;
    }
    if (picked) {
      ctaUpdate(giveawayFill(matrix.getAttribute('data-tpl-cta') || '', picked) || picked.ctaText, picked.url);
      return;
    }

    var button = ctaButton();
    if (button) {
      button.setAttribute('data-invoice-url', '');
      button.setAttribute('aria-disabled', 'true');
    }
  }

  function giveawayFixedRow(island, title, value) {
    if (!island) {
      return;
    }
    var row = island.querySelector('.pm-gw-fixed');
    if (!title) {
      if (row) {
        island.removeChild(row);
      }
      return;
    }
    if (!row) {
      row = document.createElement('div');
      row.className = 'cell cell--value pm-gw-fixed';
      row.innerHTML = '<span class="cell-main"><span class="cell-title"></span></span>'
        + '<span class="cell-trail"><span class="cell-value"></span></span>';
      island.appendChild(row);
    }
    row.querySelector('.cell-title').textContent = title;
    row.querySelector('.cell-value').textContent = value;
    titlesFit();
  }

  function pickerWatch(handler) {
    clearTimeout(picker.watch);
    picker.watch = setTimeout(handler, POLL_TIMEOUT);
  }

  function stopPicker() {
    if (!picker) {
      return;
    }
    picker.cancelled = true;
    clearTimeout(picker.timer);
    clearTimeout(picker.watch);
    clearTimeout(picker.quiet);
    setButtonBusy(picker.button, false);
    picker = null;
  }

  function failPicker() {
    if (!picker) {
      return;
    }
    stopPicker();
    showMessage(scriptText('picker-failed'), true);
  }

  function schedulePoll() {
    if (picker && !picker.cancelled) {
      picker.timer = setTimeout(pollPeer, POLL_INTERVAL);
    }
  }

  function pollPeer() {
    if (!picker || picker.cancelled) {
      return;
    }
    var current = picker;
    Aj.apiRequest('getPeerRequest', {
      flow: current.flow,
      request_id: current.peerRequestId
    }, function(result) {
      if (!picker || picker.serial !== current.serial || picker.cancelled) {
        return;
      }
      if (result.error === 'PEER_REQUEST_EXPIRED') {
        failPicker();
        return;
      }
      if (!result.error && result.status === 'ready' && result.url) {
        var url = result.url;
        stopPicker();
        openPage(url);
        return;
      }

      schedulePoll();
    });
  }

  function requestNativePeer() {
    if (!picker || picker.cancelled) {
      return;
    }
    var current = picker;

    pickerWatch(function() {
      silentPicker = true;
      setButtonBusy(current.button, false);
      fallbackToBot(current.flow, current.button);
    });
    if (webApp().platform !== 'android') {

      current.quiet = setTimeout(function() {
        if (picker !== current || current.cancelled) {
          return;
        }
        if (offerBotInPage(current.flow, current.button)) {
          silentPicker = true;
          clearTimeout(current.watch);
          setButtonBusy(current.button, false);
        }
      }, PICKER_QUIET);
    }
    try {
      webApp().requestChat(current.webappRequestId, function(sent) {
        silentPicker = false;
        clearTimeout(current.quiet);
        withdrawBotInPage(current.button);
        if (!picker || picker.serial !== current.serial || picker.cancelled) {
          return;
        }
        if (!sent) {

          stopPicker();
          return;
        }
        setButtonBusy(current.button, true);

        pickerWatch(failPicker);
        schedulePoll();
      });
    } catch (error) {
      stopPicker();
      fallbackToBot(current.flow, current.button);
    }
  }

  function startPicker(flow, chatType, button) {
    var app = webApp();
    if (!app) {
      return;
    }

    if (!app.isVersionAtLeast('9.6') || silentPicker) {
      fallbackToBot(flow, button);
      return;
    }
    stopPicker();
    clearMessage();
    picker = {
      flow: flow,
      chatType: chatType || '',
      button: button,
      webappRequestId: '',
      peerRequestId: 0,
      serial: ++pickerSequence,
      timer: 0,
      watch: 0,
      quiet: 0,
      cancelled: false
    };
    var current = picker;
    setButtonBusy(button, true);
    pickerWatch(failPicker);
    Aj.apiRequest('requestPeer', {
      flow: flow,
      chat_type: current.chatType
    }, function(result) {
      if (!picker || picker.serial !== current.serial || picker.cancelled) {
        return;
      }
      if (result.error || !result.webapp_req_id || !result.request_id) {
        failPicker();
        return;
      }
      picker.webappRequestId = result.webapp_req_id;
      picker.peerRequestId = result.request_id;
      requestNativePeer();
    });
  }

  function botTarget(flow) {
    var username = window.Aj && Aj.state && Aj.state.botUsername ? Aj.state.botUsername : 'PremiumBot';
    var commands = {
      stars_gift: '/stars',
      premium_giveaway: '/giveaway',
      stars_giveaway: '/stars_giveaway'
    };
    var command = flow === 'gift' ? '' : commands[flow] || '/status';
    return {
      url: 'https://t.me/' + username + (command ? '' : '?start=gift'),
      command: command,
      values: {bot: '@' + username, command: command}
    };
  }

  function offerBotInPage(flow, button) {
    var app = webApp();
    var container = button ? button.closest('.pm-picker') : null;
    var legacy = container ? container.querySelector('.pm-picker-legacy') : null;
    if (!app || !legacy) {
      return false;
    }
    var target = botTarget(flow);
    legacy.hidden = false;
    var status = container.querySelector('.pm-picker-status');
    if (status) {
      status.textContent = target.command ? scriptText('bot-text', target.values) : '';
    }

    if (legacy.firstChild) {
      return true;
    }
    var link = document.createElement('a');
    link.href = target.url;
    link.className = 'cell cell--action is-tappable fx-press island';
    var main = document.createElement('span');
    main.className = 'cell-main';
    var title = document.createElement('span');
    title.className = 'cell-title';
    title.textContent = scriptText('bot-open', target.values);
    main.appendChild(title);
    link.appendChild(main);
    link.addEventListener('click', function(event) {
      event.preventDefault();
      app.openTelegramLink(target.url);
    }, false);
    legacy.appendChild(link);
    return true;
  }

  function withdrawBotInPage(button) {
    var container = button ? button.closest('.pm-picker') : null;
    var legacy = container ? container.querySelector('.pm-picker-legacy') : null;
    if (!legacy || legacy.hidden) {
      return;
    }
    legacy.hidden = true;
    var status = container.querySelector('.pm-picker-status');
    if (status) {
      status.textContent = '';
    }
  }

  function fallbackToBot(flow, button) {
    var app = webApp();
    if (!app) {
      return;
    }
    var target = botTarget(flow);
    var openBot = function() {
      app.openTelegramLink(target.url);
    };
    if (!target.command) {
      openBot();
      return;
    }
    if (app.isVersionAtLeast('6.2')) {
      try {
        app.showPopup({
          title: scriptText('bot-title', target.values),
          message: scriptText('bot-text', target.values),
          buttons: [
            {id: 'open', type: 'default', text: scriptText('bot-open', target.values)},
            {id: 'cancel', type: 'cancel'}
          ]
        }, function(buttonId) {
          if (buttonId === 'open') {
            openBot();
          }
        });
      } catch (error) {

        if (error.message !== 'WebAppPopupOpened') {
          openBot();
        }
      }
      return;
    }
    if (!offerBotInPage(flow, button)) {
      openBot();
    }
  }

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function rise(element, index) {
    if (!element.animate) {
      return;
    }
    var calm = reducedMotion();
    element.animate(calm ? [{opacity: 0}, {opacity: 1}] : [{opacity: 0, transform: 'translateY(8px)'}, {opacity: 1, transform: 'none'}], {
      duration: calm ? 200 : 320,
      delay: calm ? 0 : Math.min(index, 7) * 30,
      easing: 'cubic-bezier(.2, .8, .2, 1)',
      fill: 'backwards'
    });
  }

  function showMorePacks(button) {
    var extras = document.querySelectorAll('.js-pack-extra');
    for (var i = 0; i < extras.length; i++) {
      extras[i].hidden = false;
      rise(extras[i], i);
    }
    button.setAttribute('aria-expanded', 'true');
    button.hidden = true;

    if (extras.length) {
      extras[0].focus({preventScroll: true});
    }
  }

  function releasePress() {
    if (pressed) {
      pressed.classList.remove('is-pressed');
      pressed = null;
    }
  }

  function onPress(event) {
    var type = event.type;
    if (type === 'pointerdown' || type === 'keydown') {
      var down = type === 'pointerdown' ? event.button === 0 : !event.repeat && (event.key === ' ' || event.key === 'Enter');
      var target = down && event.target && event.target.closest ? event.target.closest('.fx-press') : null;
      if (target && !target.disabled && target.getAttribute('aria-disabled') !== 'true') {
        releasePress();
        pressed = target;
        target.classList.add('is-pressed');
      }
      return;
    }

    if ((type !== 'pointerleave' && type !== 'blur') || event.target === pressed) {
      releasePress();
    }
  }

  function rightToLeft(node) {
    return !!window.getComputedStyle && window.getComputedStyle(node).direction === 'rtl';
  }

  function isolateFigures(text) {
    return text.replace(/[−+]?[$€£¥₹]?\d(?:[\d.,]*\d)?%?/g, function(figure, at) {
      return /[−+$€£¥₹%]/.test(figure) && text.charAt(at - 1) !== '⁦' ? '⁦' + figure + '⁩' : figure;
    });
  }

  function isolatePageFigures() {
    var boxes = document.querySelectorAll('.badge, .plan-saving, .hero-title, .hero-subtitle');
    for (var i = 0; i < boxes.length; i++) {
      if (!rightToLeft(boxes[i])) {
        continue;
      }
      var walker = document.createTreeWalker(boxes[i], NodeFilter.SHOW_TEXT, null, false);
      for (var node = walker.nextNode(); node; node = walker.nextNode()) {
        var text = isolateFigures(node.data);
        if (text !== node.data) {
          node.data = text;
        }
      }
    }
  }

  function dateFormat(lang) {
    var options = {day: 'numeric', month: 'long', year: 'numeric', calendar: 'gregory', numberingSystem: 'latn'};
    var tags = [lang + '-u-ca-gregory-nu-latn', lang];
    for (var i = 0; i < tags.length; i++) {
      try {
        var format = new Intl.DateTimeFormat(tags[i], options);
        var resolved = format.resolvedOptions();
        if (resolved.calendar === 'gregory' && resolved.numberingSystem === 'latn') {
          return format;
        }
      } catch (error) {}
    }
    return null;
  }

  function localizeDates() {
    var app = webApp();
    var user = app && app.initDataUnsafe ? app.initDataUnsafe.user : null;
    var lang = document.documentElement.lang || (user && user.language_code);

    isolatePageFigures();
    var format = lang && window.Intl && Intl.DateTimeFormat ? dateFormat(lang) : null;
    if (!format) {
      return;
    }
    var nodes = document.querySelectorAll('time[datetime]');
    for (var i = 0; i < nodes.length; i++) {
      var date = new Date(nodes[i].getAttribute('datetime'));
      if (!isNaN(date.getTime())) {
        try {

          nodes[i].textContent = format.format(date).replace(/ /g, ' ');
        } catch (error) {}
      }
    }
  }

  var prizeSwap = null;
  var prizeSwapComing = false;
  var PRIZE_SWAP_CLASSES = ['pm-swap', 'pm-swap-all'];
  var PRIZE_SLIDE_MS = 380;
  var PRIZE_OUT_MS = 180;
  var PRIZE_IN_MS = 380;
  var PRIZE_WAY_PX = 40;
  var PRIZE_SLIDE_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
  var PRIZE_IN_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

  var PRIZE_MOVE_EASE = 'cubic-bezier(0.65, 0, 0.35, 1)';

  function prizeGhost(layer, el) {
    var rect = el ? el.getBoundingClientRect() : null;
    if (!rect || !rect.width || !rect.height) {
      return null;
    }
    var copy = el.cloneNode(true);
    var named = copy.querySelectorAll('[id], [name]');
    for (var i = 0; i < named.length; i++) {
      named[i].removeAttribute('id');
      named[i].removeAttribute('name');
    }
    copy.removeAttribute('id');
    copy.style.cssText += '; position: absolute; left: ' + rect.left + 'px; top: ' + rect.top + 'px; width: ' + rect.width +
      'px; height: ' + rect.height + 'px; margin: 0; box-sizing: border-box;';
    var node = copy;
    for (var parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      var wrap = parent.cloneNode(false);
      wrap.removeAttribute('id');
      wrap.style.cssText = 'display: contents';
      wrap.appendChild(node);
      node = wrap;
    }
    layer.appendChild(node);
    return copy;
  }

  function prizeSign(el) {
    return el.textContent.replace(/\s+/g, ' ').trim();
  }

  function prizeLocalSwitch(link, both) {
    var segments = link.parentNode.querySelectorAll('.segment');
    var target = '';
    for (var i = 0; i < segments.length; i++) {
      var is_tap = segments[i] === link;
      segments[i].classList.toggle('is-active', is_tap);
      if (is_tap) {
        target = segments[i].getAttribute('href').indexOf('stars') >= 0 ? 'stars' : 'premium';
      }
    }
    if (!target) {
      return;
    }
    both.setAttribute('data-prize-both', target);
    for (var i = 0; i < segments.length; i++) {
      var is_tap2 = segments[i] === link;
      if (is_tap2) {
        segments[i].setAttribute('aria-current', 'true');
      } else {
        segments[i].removeAttribute('aria-current');
      }
    }
    both.classList.toggle('commerce--giveaway-premium', target === 'premium');
    both.classList.toggle('commerce--giveaway-stars', target === 'stars');
    var stage = document.querySelector('.fx-stage');
    if (stage) {
      stage.classList.toggle('fx-stage--boost', target === 'premium');
      stage.classList.toggle('fx-stage--stars', target === 'stars');
    }
    var light_stage = document.querySelector('.fx-light__stage');
    if (light_stage) {
      light_stage.classList.toggle('fx-stage--boost', target === 'premium');
      light_stage.classList.toggle('fx-stage--stars', target === 'stars');
      light_stage.style.setProperty('--fx-accent', target === 'stars' ? '249 176 4' : '90 111 246');
    }
    if (window.Premium3D) {
      window.Premium3D.mount(document);
    }
    if (window.PremiumFx) {
      window.PremiumFx.mount(document);
    }
    giveawayUpdate();
    hapticSelection();
  }

  function prizeSections(page) {
    var all = page ? page.querySelectorAll('.fx-sheet > .section, .fx-sheet > .gw-prize > .section') : [];
    var shown = [];
    for (var i = 0; i < all.length; i++) {
      if (all[i].getClientRects().length) {
        shown.push(all[i]);
      }
    }
    return shown;
  }

  function prizeShown(page, selector) {
    var all = page ? page.querySelectorAll(selector) : [];
    for (var i = 0; i < all.length; i++) {
      if (all[i].getClientRects().length && getComputedStyle(all[i]).visibility !== 'hidden') {
        return all[i];
      }
    }
    return null;
  }

  function prizeUncover(swap) {
    for (var i = 0; i < swap.under.length; i++) {
      if (swap.under[i].isConnected) {
        swap.under[i].style.visibility = '';
      }
    }
    swap.under = [];
  }

  function prizeSwapDrop() {
    var swap = prizeSwap;
    prizeSwap = null;
    prizeSwapComing = false;
    document.documentElement.classList.remove('pm-swap-on');
    if (swap) {
      clearTimeout(swap.timer);
      prizeUncover(swap);

      for (var k = 0; swap.kept && k < swap.kept.length; k++) {
        swap.kept[k].style.opacity = '';
      }
      if (swap.layer && swap.layer.parentNode) {
        swap.layer.parentNode.removeChild(swap.layer);
      }
    }
  }

  function prizeSlide(copy, bar, from, to, stars) {
    var real = bar.querySelectorAll('.segment-face');

    var held = bar.querySelectorAll('.segment');
    var h;
    for (h = 0; h < held.length; h++) {
      held[h].classList.remove('is-pressed');
      held[h].style.transition = 'none';
    }
    var box = bar.getBoundingClientRect();
    var a = real[from].getBoundingClientRect();
    var b = real[to].getBoundingClientRect();
    for (h = 0; h < held.length; h++) {
      held[h].style.transition = '';
    }
    var plain = getComputedStyle(real[to]).color;
    var inks = getComputedStyle(document.documentElement);
    var ink = inks.getPropertyValue('--tone-solid-ink').trim();

    var gold = inks.getPropertyValue('--gold-label-ink').trim() || ink;
    var leave = stars ? gold : ink;
    var arrive = stars ? ink : gold;
    var row = copy.cloneNode(true);
    row.className = 'segmented segment-thumb-row';
    row.style.cssText = 'left: ' + (box.left - b.left) + 'px; top: ' + (box.top - b.top) + 'px; width: ' + box.width + 'px; height: ' + box.height + 'px;';
    var faces = copy.querySelectorAll('.segment-face');
    for (var i = 0; i < faces.length; i++) {
      faces[i].style.color = plain;
    }
    var thumb = document.createElement('i');
    thumb.className = 'segment-thumb segment-thumb--' + (stars ? 'stars' : 'premium');
    thumb.style.cssText = 'left: ' + (b.left - box.left) + 'px; top: ' + (b.top - box.top) + 'px; width: ' + b.width + 'px; height: ' + b.height + 'px;';
    if (arrive) {
      thumb.style.setProperty('--thumb-ink', arrive);
    }
    var next = document.createElement('i');
    next.className = 'segment-thumb--' + (stars ? 'premium' : 'stars');
    thumb.appendChild(next);
    thumb.appendChild(row);
    copy.classList.add('is-sliding');
    copy.appendChild(thumb);
    var way = b.left - a.left;
    var timing = {duration: PRIZE_SLIDE_MS, easing: PRIZE_SLIDE_EASE};
    thumb.animate([{transform: 'translateX(' + -way + 'px)'}, {transform: 'translateX(0px)'}], timing);
    row.animate([{transform: 'translateX(' + way + 'px)'}, {transform: 'translateX(0px)'}], timing);
    next.animate([{opacity: 0}, {opacity: 1}], timing);
    if (leave !== arrive) {
      thumb.animate([{'--thumb-ink': leave}, {'--thumb-ink': arrive}], timing);
    }
  }

  function onPrizeSwitch(event) {
    var link = event.target && event.target.closest ? event.target.closest('.commerce--giveaway .segmented a.segment[href]') : null;
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (link.classList.contains('is-active') || prizeSwap) {
      return;
    }

    var both = document.querySelector('[data-prize-both]');
    var url = link.getAttribute('href');
    var root = document.documentElement;
    var page = link.closest('.commerce--giveaway');
    var bar = link.parentNode;
    var segments = bar.querySelectorAll('.segment');
    var from = -1;
    var to = -1;
    var i;
    for (i = 0; i < segments.length; i++) {
      if (segments[i] === link) {
        to = i;
      } else if (segments[i].classList.contains('is-active')) {
        from = i;
      }
    }
    for (i = 0; i < PRIZE_SWAP_CLASSES.length; i++) {
      root.classList.remove(PRIZE_SWAP_CLASSES[i]);
    }
    root.classList.add('pm-swap');
    var still = root.classList.contains('fx-reduce') ||
      (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (still || from < 0 || !bar.animate) {
      if (both) {
        prizeLocalSwitch(link, both);
      } else {
        prizeSwapComing = true;
        openPage(url);
      }
      return;
    }
    root.classList.add('pm-swap-all');
    var layer = document.createElement('div');
    layer.className = 'pm-ghost';
    layer.setAttribute('aria-hidden', 'true');
    var parts = [];
    var leaving = prizeSections(page);
    for (i = 0; i < leaving.length; i++) {
      parts.push({
        copy: prizeGhost(layer, leaving[i]),
        sign: prizeSign(leaving[i]),
        top: leaving[i].getBoundingClientRect().top
      });
    }
    var pay = page.querySelector('.cta-bar');
    var payCopy = prizeGhost(layer, pay);
    var heading = page.querySelector('.hero-title');
    var caption = prizeShown(page, '.hero-subtitle');
    var title = prizeGhost(layer, heading);
    var words = prizeGhost(layer, caption);
    var copy = prizeGhost(layer, bar);
    document.body.appendChild(layer);

    var under = [];
    var put = function(el, made) {
      if (el && made) {
        el.style.visibility = 'hidden';
        under.push(el);
      }
    };
    for (i = 0; i < leaving.length; i++) {
      put(leaving[i], parts[i].copy);
    }
    put(pay, payCopy);
    put(heading, title);
    put(caption, words);
    if (copy) {

      root.classList.add('pm-swap-on');
      prizeSlide(copy, bar, from, to, page.classList.contains('commerce--giveaway-stars'));
    }

    prizeSwap = {
      layer: layer,
      under: under,
      parts: parts,
      pay: payCopy,
      paySign: pay ? prizeSign(pay) : '',
      title: title,
      words: words,
      bar: copy,
      way: to > from ? 1 : -1,

      on: !!copy,
      timer: setTimeout(prizeSwapDrop, 4000)
    };
    if (both) {
      prizeLocalSwitch(link, both);
      prizeSwapRun();
    } else {
      prizeSwapComing = true;
      openPage(url);
    }
  }

  function prizeSwapRun() {
    var swap = prizeSwap;
    if (!swap || swap.ran) {
      return;
    }
    swap.ran = true;
    prizeSwapComing = false;
    clearTimeout(swap.timer);
    prizeUncover(swap);
    var i;
    var page = document.querySelector('.commerce--giveaway');
    var fresh = prizeSections(page);

    var words = prizeShown(page, '.hero-subtitle');
    var bar = page ? page.querySelector('.fx-sheet > .segmented') : null;
    var shift = bar && swap.bar && swap.bar.parentNode ? bar.getBoundingClientRect().top - swap.bar.getBoundingClientRect().top : 0;
    var tall = words ? words.getBoundingClientRect().height : 0;
    var move = {duration: PRIZE_IN_MS, easing: PRIZE_MOVE_EASE};
    var gone = [{opacity: 1, transform: 'translateX(0px)'}, {opacity: 0, transform: 'translateX(' + (-PRIZE_WAY_PX * swap.way) + 'px)'}];
    var come = [{opacity: 0, transform: 'translateX(' + (PRIZE_WAY_PX * swap.way) + 'px)'}, {opacity: 1, transform: 'translateX(0px)'}];
    var out = {duration: PRIZE_OUT_MS, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards'};
    var kept = [];
    for (i = 0; i < swap.parts.length; i++) {
      var part = swap.parts[i];
      var copy = part.copy;
      if (fresh[i] && prizeSign(fresh[i]) === part.sign) {
        kept[i] = true;
        var lift = part.top - fresh[i].getBoundingClientRect().top;
        if (copy && copy.parentNode) {

          fresh[i].style.opacity = '0.01';
          swap.kept = swap.kept || [];
          swap.kept.push(fresh[i]);
          if (Math.abs(lift) > 0.5) {
            copy.animate([{transform: 'translateY(0px)'}, {transform: 'translateY(' + (-lift) + 'px)'}], {duration: move.duration, easing: move.easing, fill: 'forwards'});
          }
        } else if (Math.abs(lift) > 0.5) {
          fresh[i].animate([{transform: 'translateY(' + lift + 'px)'}, {transform: 'translateY(0px)'}], move);
        }
      } else if (copy) {
        copy.animate(gone, out);
      }
    }
    var step = 0;
    for (i = 0; i < fresh.length; i++) {
      if (!kept[i]) {
        fresh[i].animate(come, {duration: PRIZE_IN_MS, delay: 110 + Math.min(step++, 3) * 50, easing: PRIZE_IN_EASE, fill: 'backwards'});
      }
    }
    if (words && words.animate && Math.abs(shift) > 0.5) {
      words.animate([{height: Math.max(0, tall - shift) + 'px'}, {height: tall + 'px'}], move);
      swap.bar.animate([{transform: 'translateY(0px)'}, {transform: 'translateY(' + shift + 'px)'}], {duration: move.duration, easing: move.easing, fill: 'forwards'});
    }
    var pay = page ? page.querySelector('.cta-bar') : null;
    if (pay && prizeSign(pay) === swap.paySign) {
      if (swap.pay && swap.pay.parentNode) {
        swap.pay.parentNode.removeChild(swap.pay);
      }
    } else if (swap.pay) {

      swap.pay.animate([{opacity: 1}, {opacity: 0}], {duration: 240, easing: 'ease-in-out', fill: 'forwards'});
    }
    if (swap.title) {

      var heading = page ? page.querySelector('.hero-title') : null;
      var fade = {duration: 320, easing: PRIZE_MOVE_EASE};
      if (heading && heading.animate) {
        var was = swap.title.getBoundingClientRect();
        var now = heading.getBoundingClientRect();
        if (prizeSign(heading) === prizeSign(swap.title) &&
          Math.abs(was.left - now.left) + Math.abs(was.top - now.top) + Math.abs(was.width - now.width) < 1) {
          var glow = getComputedStyle(heading).filter;
          var clear = glow.replace(/rgba?\([^)]*\)/g, 'transparent');
          heading.animate([{filter: clear === glow ? 'none' : clear}, {filter: glow}], fade);
        } else {
          heading.animate([{opacity: 0}, {opacity: 1}], {duration: fade.duration, easing: fade.easing, fill: 'backwards'});
        }
      }
      swap.title.animate([{opacity: 1}, {opacity: 0}], {duration: fade.duration, easing: fade.easing, fill: 'forwards'});
    }
    if (swap.words) {
      swap.words.animate([{opacity: 1}, {opacity: 0}], {duration: 300, easing: 'ease-in-out', fill: 'forwards'});
    }
    if (words && words.animate) {
      words.animate([{opacity: 0}, {opacity: 1}], {duration: 320, delay: 80, easing: 'ease-in-out', fill: 'backwards'});
    }

    swap.timer = setTimeout(prizeSwapDrop, PRIZE_SLIDE_MS + 60);
  }

  function loaderPlain() {
    if (window.Aj && window.Aj.viewTransition) {
      window.Aj.viewTransition = false;
    }
  }

  function openPage(url) {
    loaderPlain();
    if (window.Aj && typeof window.Aj.location === 'function') {
      window.Aj.location(url);
    } else {
      window.location.href = url;
    }
  }

  var barKept = false;
  var NAV_KEY = 'pm-nav';

  var NAV_FRESH_MS = 10000;
  var pageWatchTimer = 0;

  function navLeave() {
    try {
      piecesNote();
      var left = { t: Date.now(), swap: null, bar: barKept, pieces: Object.keys(pieceSigns.set) };
      if (prizeSwap && prizeSwapComing) {
        left.swap = { way: prizeSwap.way, paySign: prizeSwap.paySign, parts: [] };
        for (var i = 0; i < prizeSwap.parts.length; i++) {
          left.swap.parts.push({ sign: prizeSwap.parts[i].sign, top: prizeSwap.parts[i].top });
        }
      }
      window.sessionStorage.setItem(NAV_KEY, JSON.stringify(left));
    } catch (error) {}
  }

  function navArrive() {
    try {
      var raw = window.sessionStorage.getItem(NAV_KEY);
      if (!raw) {
        return null;
      }
      window.sessionStorage.removeItem(NAV_KEY);
      var left = JSON.parse(raw);
      return left && Date.now() - left.t < NAV_FRESH_MS ? left : null;
    } catch (error) {
      return null;
    }
  }

  var pieceSigns = null;
  var pieceTimer = 0;

  function pieceBox(el) {
    var x = 0;
    var y = 0;
    var last = el;
    for (var node = el; node; node = node.offsetParent) {
      x += node.offsetLeft + (node === el ? 0 : node.clientLeft);
      y += node.offsetTop + (node === el ? 0 : node.clientTop);
      last = node;
    }

    if (last === document.body || last === document.documentElement) {
      x -= window.pageXOffset;
      y -= window.pageYOffset;
    }
    return x + ',' + y + ',' + el.offsetWidth + ',' + el.offsetHeight;
  }

  function pieceSign(el, box) {
    var text = el.offsetWidth ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '';
    if (!text) {
      return '';
    }
    var line = el.tagName + '|' + (el.classList[0] || '') + '|' + text.slice(0, 80) + '|' + text.length + '|' + (box ? box(el) : pieceBox(el));
    var hash = 2166136261;
    for (var i = 0; i < line.length; i++) {
      hash = Math.imul(hash ^ line.charCodeAt(i), 16777619);
    }
    return String(hash >>> 0);
  }

  function pieceChain(node, memo) {
    var sum = memo.get(node);
    if (!sum) {
      var up = node.offsetParent ? pieceChain(node.offsetParent, memo) : null;
      sum = up ? [node.offsetLeft + node.clientLeft + up[0], node.offsetTop + node.clientTop + up[1], up[2]] :
        [node.offsetLeft + node.clientLeft, node.offsetTop + node.clientTop, node];
      memo.set(node, sum);
    }
    return sum;
  }

  function piecesNote() {
    heroNote();
    var memo = new Map();
    var box = function(el) {
      var up = el.offsetParent ? pieceChain(el.offsetParent, memo) : null;
      var x = el.offsetLeft + (up ? up[0] : 0);
      var y = el.offsetTop + (up ? up[1] : 0);
      var last = up ? up[2] : el;
      if (last === document.body || last === document.documentElement) {
        x -= window.pageXOffset;
        y -= window.pageYOffset;
      }
      return x + ',' + y + ',' + el.offsetWidth + ',' + el.offsetHeight;
    };

    var worded = {
      acceptNode: function(node) {
        return /\S/.test(node.textContent || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    };
    var screens = document.querySelectorAll('.screen');
    var set = {};
    for (var s = 0; s < screens.length; s++) {
      var walk = document.createTreeWalker(screens[s], NodeFilter.SHOW_ELEMENT, worded);
      for (var node = walk.nextNode(); node; node = walk.nextNode()) {
        var sign = typeof node.offsetWidth === 'number' ? pieceSign(node, box) : '';
        if (sign) {
          set[sign] = 1;
        }
      }
    }

    pieceSigns = { screen: document.querySelector('.screen'), until: Infinity, set: set };
  }

  function piecesSoon() {
    clearTimeout(pieceTimer);
    pieceTimer = setTimeout(piecesNote, 200);
  }

  var seenPages = {};
  var arrival = null;

  function pageArrival() {
    var screen = document.querySelector('.screen');
    if (!arrival || arrival.screen !== screen) {

      var key = !screen ? '' : window.location.pathname + '|' + (screen.getAttribute('data-route') || '') + '|' +
        (screen.querySelector('.pm-picker') ? 'pick' : '') + (screen.querySelector('.js-invoice') ? 'pay' : '');
      var result = !!(screen && screen.querySelector('.result-screen'));
      arrival = { screen: screen, again: !result && !!seenPages[key], kept: null, calmed: false };
      seenPages[key] = 1;
    }
    return arrival;
  }

  function piecesKeep() {
    var here = pageArrival();
    var left = pieceSigns;
    var screen = here.screen;

    if (left && left.screen === screen) {
      return;
    }
    pieceSigns = null;
    if (!screen || typeof document.getAnimations !== 'function' || typeof WeakMap !== 'function') {
      return;
    }
    if (left && Date.now() > left.until) {
      left = null;
    }
    if (!left && !here.again) {
      return;
    }
    var SAME = 1;
    var HOLDS = 2;
    var kept = new WeakMap();
    var all = left ? screen.querySelectorAll('*') : [];
    var any = false;
    var i;
    var node;
    for (i = 0; i < all.length; i++) {
      var sign = typeof all[i].offsetWidth === 'number' ? pieceSign(all[i]) : '';
      if (sign && left.set[sign]) {
        any = true;
        kept.set(all[i], SAME);
        for (node = all[i].parentNode; node && node !== screen && !kept.has(node); node = node.parentNode) {
          kept.set(node, HOLDS);
        }
      }
    }
    here.kept = kept;
    if (!any && !here.again) {
      return;
    }
    var runs = document.getAnimations();
    var entering = [];
    var el;
    var timing;
    for (i = 0; i < runs.length; i++) {
      el = runs[i].animationName && runs[i].effect ? runs[i].effect.target : null;
      timing = el && runs[i].effect.getComputedTiming ? runs[i].effect.getComputedTiming() : null;
      entering.push(timing && timing.iterations !== Infinity && screen.contains(el) ? el : null);
    }
    for (i = 0; i < runs.length; i++) {
      el = entering[i];
      if (!el) {
        continue;
      }
      var run = runs[i];
      var hit = here.again || kept.has(el);
      for (node = el.parentNode; !hit && node && node !== screen; node = node.parentNode) {
        hit = kept.get(node) === SAME;
      }
      if (!hit) {
        continue;
      }

      if (!here.again && kept.get(el) === HOLDS && !run.effect.pseudoElement) {
        piecesHandDown(el, run.effect.getKeyframes(), run.effect.getTiming(), kept, entering, 0);
      }
      run.cancel();
    }
  }

  function piecesHandDown(el, frames, timing, kept, entering, depth) {
    for (var i = 0; i < el.children.length; i++) {
      var child = el.children[i];
      var state = kept.get(child);
      if (state === 1 || child.classList.contains('is-kept')) {
        continue;
      }
      if (state === 2) {
        if (depth < 6) {
          piecesHandDown(child, frames, timing, kept, entering, depth + 1);
        }
        continue;
      }

      if (entering.indexOf(child) < 0 && child.animate && child.getClientRects().length) {
        var plain = [];
        for (var k = 0; k < frames.length; k++) {
          var frame = {};
          for (var name in frames[k]) {
            if (name !== 'computedOffset' && name !== 'composite') {
              frame[name] = frames[k][name];
            }
          }
          plain.push(frame);
        }
        child.animate(plain, timing);
      }
    }
  }

  var CALM_MS = 180;

  function calmArrive() {
    var here = arrival;
    if (!here || !here.again || here.calmed || !here.screen) {
      return;
    }
    here.calmed = true;
    if (prizeSwap || prizeSwapComing || reducedMotion() || document.documentElement.classList.contains('fx-reduce')) {
      return;
    }
    var kept = here.kept;
    var walk = function(el, depth) {
      if (el.classList.contains('is-kept') || (kept && kept.get(el) === 1) || el.getAttribute('aria-hidden') === 'true') {
        return;
      }
      if (depth < 7 && ((kept && kept.get(el) === 2) || el.classList.contains('cta-bar') || el.querySelector('.is-kept, canvas'))) {
        for (var i = 0; i < el.children.length; i++) {
          walk(el.children[i], depth + 1);
        }
        return;
      }
      if (el.animate && el.getClientRects().length && (el.textContent || '').trim() && !(el.getAnimations && el.getAnimations().length)) {
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: CALM_MS, easing: 'ease-out' });
      }
    };
    walk(here.screen, 0);
  }

  function launchHold() {
    if (typeof document.getAnimations !== 'function') {
      return 0;
    }
    var runs = document.getAnimations();
    var held = [];
    var i;
    var el;
    var timing;
    for (i = 0; i < runs.length; i++) {
      el = runs[i].effect ? runs[i].effect.target : null;
      timing = el && runs[i].animationName === 'fx-in-fade' && el.classList.contains('fx-sheet') ? runs[i].effect.getComputedTiming() : null;
      if (timing && timing.delay >= 300) {
        held.push({ sheet: el, hold: timing.delay });
      }
    }
    for (i = 0; i < runs.length && held.length; i++) {
      el = runs[i].animationName && runs[i].effect ? runs[i].effect.target : null;
      timing = el && runs[i].effect.getComputedTiming ? runs[i].effect.getComputedTiming() : null;
      if (!timing || timing.iterations === Infinity) {
        continue;
      }
      for (var h = 0; h < held.length; h++) {
        if (held[h].sheet !== el && held[h].sheet.contains(el)) {
          runs[i].currentTime = (runs[i].currentTime || 0) - held[h].hold;
          break;
        }
      }
    }
    return held.length ? held[0].hold : 0;
  }

  var heroLeft = null;
  var HERO_OUT_MS = 200;
  var HERO_IN_MS = 340;
  var HERO_EDGE = 84;

  function heroOf() {
    var all = document.querySelectorAll('.screen .pm-mark[data-icon3d], .screen .hero-media');
    for (var i = 0; i < all.length; i++) {
      if (all[i].getClientRects().length) {
        return all[i];
      }
    }
    return null;
  }

  function heroBox(el) {
    var box = pieceBox(el).split(',');
    return { x: Number(box[0]) + Number(box[2]) / 2, y: Number(box[1]) + Number(box[3]) / 2, w: Number(box[2]) };
  }

  function heroNote() {
    var el = heroOf();
    heroLeft = null;
    if (!el) {
      return;
    }
    var star = el.hasAttribute('data-icon3d');
    var box = heroBox(el);
    var drawn = star ? null : el.querySelector('canvas');
    var picture = null;
    var at = null;
    if (drawn && drawn.width && drawn.height) {
      try {
        picture = document.createElement('canvas');
        picture.width = drawn.width;
        picture.height = drawn.height;
        picture.getContext('2d').drawImage(drawn, 0, 0);
        at = drawn.getBoundingClientRect();
      } catch (error) {
        picture = null;
      }
    }
    heroLeft = { screen: document.querySelector('.screen'), star: star, x: box.x, y: box.y, w: box.w, picture: picture, at: at };
  }

  function heroGhost(left, way) {
    var holder = document.createElement('div');
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position: fixed; z-index: 3; pointer-events: none; left: ' + left.at.left.toFixed(1) + 'px; top: ' +
      left.at.top.toFixed(1) + 'px; width: ' + left.at.width + 'px; height: ' + left.at.height + 'px;';
    left.picture.style.cssText = 'display: block; width: 100%; height: 100%;';
    holder.appendChild(left.picture);
    document.body.appendChild(holder);

    var gone = holder.animate([
      { transform: 'perspective(480px) rotateY(0deg) scale(1)' },
      { transform: 'perspective(480px) rotateY(' + (-HERO_EDGE * way) + 'deg) scale(0.9)' }
    ], { duration: HERO_OUT_MS, endDelay: 16, easing: 'cubic-bezier(0.42, 0, 1, 1)', fill: 'forwards' });
    gone.onfinish = gone.oncancel = function() {
      if (holder.parentNode) {
        holder.parentNode.removeChild(holder);
      }
    };
  }

  function heroTurn() {
    var left = heroLeft;
    var screen = document.querySelector('.screen');
    if (!left || left.screen === screen) {
      return;
    }
    heroLeft = null;
    var el = heroOf();
    if (!el || !el.animate || reducedMotion() || document.documentElement.classList.contains('fx-reduce')) {
      return;
    }
    var star = el.hasAttribute('data-icon3d');
    var box = heroBox(el);

    if (star === left.star || Math.abs(box.x - left.x) > 2 || Math.abs(box.y - left.y) > 2 || Math.abs(box.w - left.w) > 2 ||
        left.y - left.w / 2 < 0 || left.y + left.w / 2 > window.innerHeight) {
      return;
    }
    var way = star ? -1 : 1;
    if (left.star) {
      if (!(window.Premium3D && window.Premium3D.leave && window.Premium3D.leave(way))) {
        return;
      }
    } else if (left.picture) {
      heroGhost(left, way);
    }

    var wait = HERO_OUT_MS;
    var timing = { duration: HERO_IN_MS, delay: wait, easing: 'cubic-bezier(0, 0, 0.58, 1)', fill: 'backwards' };
    el.classList.add('is-kept');
    el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: wait });
    if (star) {
      if (window.Premium3D && window.Premium3D.arrive) {
        window.Premium3D.arrive(el, way, wait);
      }
      el.animate([{ transform: 'scale(0.9)' }, { transform: 'none' }], timing);
    } else {
      el.animate([
        { transform: 'perspective(480px) rotateY(' + (HERO_EDGE * way) + 'deg) scale(0.9)' },
        { transform: 'perspective(480px) rotateY(0deg) scale(1)' }
      ], timing);
    }
  }

  function onPieceTap(event) {
    loaderPlain();
    if (event.target && event.target.closest && event.target.closest('a[href], .js-back, .segment')) {
      piecesNote();
    } else {
      piecesSoon();
    }
  }

  function pageLeave() {
    piecesNote();
    pageToken++;
    stopPicker();
    giveUpInvoice();
    releasePress();
    if (window.Premium3D && window.Premium3D.note) {
      window.Premium3D.note();
    }
  }

  function noteHome() {
    var plans = document.querySelector('.home--paywall .plans');
    var note = document.querySelector('.home--paywall .section--actions > .section-footer');
    if (plans && note && !plans.querySelector('.section-footer')) {
      plans.appendChild(note);
    }
  }

  var tilesWatch = null;
  var tilesWidth = 0;

  function tileBreaks(title) {
    if (title.scrollWidth > title.clientWidth) {
      return true;
    }
    var range = document.createRange();
    range.selectNodeContents(title);
    var rects = range.getClientRects();
    var lines = 0;
    var top = -Infinity;
    for (var i = 0; i < rects.length; i++) {
      if (rects[i].top > top + rects[i].height / 2) {
        lines++;
        top = rects[i].top;
      }
    }
    return lines > 2;
  }

  function tilesFit(event) {
    var sections = document.querySelectorAll('.section--actions, .section--purchases');
    if (!sections.length || (event && event.type === 'resize' && sections[0].clientWidth === tilesWidth)) {
      return;
    }
    tilesWidth = sections[0].clientWidth;
    for (var s = 0; s < sections.length; s++) {
      var titles = sections[s].querySelectorAll('.cell-title');
      var rows = false;
      sections[s].classList.remove('is-rows');
      for (var t = 0; t < titles.length && !rows; t++) {
        rows = tileBreaks(titles[t]);
      }
      if (rows) {
        sections[s].classList.add('is-rows');
      }
    }
  }

  var TILE_FLOOR = 15;

  var TILE_BARE_FLOOR = 14;
  var tileWordsWidth = 0;

  function tileTitles() {
    var all = document.querySelectorAll('.section--actions .cell-title, .section--purchases .cell-title, ' +
      '.section--tiles .cell-title');
    var fitted = titlesFound().titles;
    var titles = [];
    for (var i = 0; i < all.length; i++) {
      if (fitted.indexOf(all[i]) < 0 && !all[i].closest('.pm-ghost')) {
        titles.push(all[i]);
      }
    }
    return titles;
  }

  function tileSplits(title) {
    var walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT, null, false);
    var range = document.createRange();
    var node;
    while ((node = walker.nextNode())) {
      var words = /\S+/g;
      var word;
      while ((word = words.exec(node.data))) {
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        var rects = range.getClientRects();
        var first = null;
        for (var i = 0; i < rects.length; i++) {
          if (rects[i].width < 0.5) {
            continue;
          }
          if (!first) {
            first = rects[i];
          } else if (Math.abs(rects[i].top - first.top) > first.height / 2) {
            return true;
          }
        }
      }
    }
    return false;
  }

  function tilesShape(event) {
    var width = document.documentElement.clientWidth;
    if (event && event.type === 'resize' && width === tileWordsWidth) {
      return;
    }
    tileWordsWidth = width;
    var titles = tileTitles();
    var i;
    for (i = 0; i < titles.length; i++) {
      titleReset(titles[i]);
      var cell = titles[i].closest('.cell');
      if (cell) {
        cell.classList.remove('is-stacked');
      }
    }
    tilesFit();
    var split = [];
    for (i = 0; i < titles.length; i++) {
      if (tileSplits(titles[i])) {
        split.push(titles[i]);
      }
    }
    for (i = 0; i < split.length; i++) {
      var el = split[i];
      if (tileStep(el, TILE_FLOOR)) {
        continue;
      }
      var row = el.closest('.section--tiles .cell');
      var value = row ? row.querySelector('.cell-value') : null;
      titleReset(el);
      if (value && value.getClientRects().length) {
        row.classList.add('is-stacked');
        if (tileSplits(el)) {
          tileStep(el, TILE_FLOOR);
        }
      } else {
        tileStep(el, TILE_BARE_FLOOR);
      }
    }
  }

  function tileStep(el, floor) {
    var style = getComputedStyle(el);
    var full = {
      size: parseFloat(style.fontSize),
      line: parseFloat(style.lineHeight) || 0,
      spacing: parseFloat(style.letterSpacing) || 0
    };
    var size = Math.min(Math.round(floor * rootScale * 10) / 10, full.size);
    titleSize(el, full, size);
    if (tileSplits(el)) {
      return false;
    }
    var high = full.size;
    while (high - size > 0.15) {
      var mid = Math.round((size + high) * 5) / 10;
      titleSize(el, full, mid);
      if (tileSplits(el)) {
        high = mid;
      } else {
        size = mid;
      }
    }
    titleSize(el, full, size);
    return true;
  }

  function planPercentInline() {
    var badges = document.querySelectorAll('.cell--plan > .plan-tab > .badge');
    for (var i = 0; i < badges.length; i++) {
      var tab = badges[i].parentNode;
      var title = tab.parentNode.querySelector('.plan-title');
      if (!title) {
        continue;
      }
      title.appendChild(badges[i]);
      if (!tab.firstElementChild && !tab.textContent.trim()) {
        tab.parentNode.removeChild(tab);
      }
    }
  }

  function wasFit() {
    var lines = document.querySelectorAll('.plan-rate-line');
    for (var i = 0; i < lines.length; i++) {
      var was = lines[i].querySelector('.plan-was');
      var rate = lines[i].querySelector('.plan-rate:not(.fx-drum-copy)');
      if (!was || !rate) {
        continue;
      }
      lines[i].classList.remove('pm-was-under');
      var room = lines[i].getBoundingClientRect().width;
      var style = getComputedStyle(was);
      var pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      var width = was.getBoundingClientRect().width - pad;
      var place = rate.getBoundingClientRect().width;
      var left = room - place - (parseFloat(getComputedStyle(lines[i]).columnGap) || 0) - pad;

      var wrapped = was.getBoundingClientRect().top >= rate.getBoundingClientRect().bottom;
      if (room && width > 0 && (width > left + 0.25 || wrapped)) {
        lines[i].classList.add('pm-was-under');
      }
    }
  }

  var TITLE_FLOORS = [

    ['.hero-title, .result-title', 21.5, 19],
    ['.screen-title', 20],

    ['.sub-facts .cell--value .cell-title', 11],
    ['.cell--value .cell-title', 15],
    ['.section--perks .cell-title', 15]
  ];
  var TITLE_TILES = '.section--actions, .section--purchases';

  var ROOT_CAP = 17;
  var rootScale = 1;

  function rootFit() {
    var root = document.documentElement;
    root.style.fontSize = '';
    var size = parseFloat(getComputedStyle(root).fontSize) || 17;
    if (size > ROOT_CAP) {
      root.style.fontSize = ROOT_CAP + 'px';
      size = ROOT_CAP;
    }
    rootScale = size / 17;
  }
  var titlesWatch = null;
  var titlesWidth = 0;

  function titlesFound() {
    var titles = [];
    var floors = [];
    for (var g = 0; g < TITLE_FLOORS.length; g++) {
      var found = document.querySelectorAll(TITLE_FLOORS[g][0]);

      var floor = TITLE_FLOORS[g][2] && window.innerWidth < 360 ? TITLE_FLOORS[g][2] : TITLE_FLOORS[g][1];
      for (var i = 0; i < found.length; i++) {

        if (titles.indexOf(found[i]) < 0 && !found[i].closest(TITLE_TILES + ', .pm-ghost')) {
          titles.push(found[i]);
          floors.push(Math.round(floor * rootScale * 10) / 10);
        }
      }
    }
    return {titles: titles, floors: floors};
  }

  function titleLines(el, style) {
    var line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
    return Math.round((el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / line);
  }

  function titleReset(el) {
    el.style.fontSize = '';
    el.style.lineHeight = '';
    el.style.letterSpacing = '';
  }

  function titleSize(el, full, size) {
    var ratio = size / full.size;
    el.style.fontSize = size + 'px';
    if (full.line) {
      el.style.lineHeight = full.line * ratio + 'px';
    }
    if (full.spacing) {
      el.style.letterSpacing = full.spacing * ratio + 'px';
    }
  }

  function titlesFit(event) {
    var width = document.documentElement.clientWidth;
    if (event && event.type === 'resize' && width === titlesWidth) {
      return;
    }
    titlesWidth = width;

    var desktop = document.documentElement.classList.contains('platform-desktop');
    var gutter = desktop ? Math.max(window.innerWidth - width, 0) : 0;
    var set = titlesFound();
    var i;
    for (i = 0; i < set.titles.length; i++) {
      titleReset(set.titles[i]);
      var cell = set.titles[i].closest('.cell--value');
      if (cell) {
        cell.classList.remove('is-stacked');
      }
      titleWatch(set.titles[i]);
    }

    var wide = [];
    for (i = 0; i < set.titles.length; i++) {
      if (titleLines(set.titles[i], getComputedStyle(set.titles[i])) > 1) {
        wide.push(i);
      }
    }
    for (var w = 0; w < wide.length; w++) {
      var el = set.titles[wide[w]];
      titleStep(el, set.floors[wide[w]], gutter);

      var row = el.closest('.cell--value');
      if (row && row.firstElementChild === el.parentNode && titleLines(el, getComputedStyle(el)) > 1) {
        row.classList.add('is-stacked');
        titleReset(el);
        if (titleLines(el, getComputedStyle(el)) > 1) {
          titleStep(el, set.floors[wide[w]], gutter);
        }
      }
    }

    var rows = [];
    for (i = 0; i < set.titles.length; i++) {
      var lead = set.titles[i].closest('.cell--value');
      if (lead && lead.firstElementChild === set.titles[i].parentNode && !lead.classList.contains('is-stacked')) {
        rows.push(lead);
      }
    }
    var kept = [];
    for (i = 0; i < rows.length; i++) {
      kept.push(rows[i].style.width);
      rows[i].style.width = 'min-content';
    }
    var over = [];
    for (i = 0; i < rows.length; i++) {
      var body = rows[i].parentNode;
      var bodyStyle = getComputedStyle(body);
      var room = body.clientWidth - parseFloat(bodyStyle.paddingLeft) - parseFloat(bodyStyle.paddingRight);
      over.push(rows[i].offsetWidth > room + 0.5);
    }
    for (i = 0; i < rows.length; i++) {
      rows[i].style.width = kept[i];
    }
    for (i = 0; i < rows.length; i++) {
      if (over[i]) {
        var at = set.titles.indexOf(rows[i].querySelector(':scope > :first-child > .cell-title'));
        rows[i].classList.add('is-stacked');
        if (at >= 0) {
          titleReset(set.titles[at]);
          if (titleLines(set.titles[at], getComputedStyle(set.titles[at])) > 1) {
            titleStep(set.titles[at], set.floors[at], gutter);
          }
        }
      }
    }
  }

  function titleStep(el, base, gutter) {
    var style = getComputedStyle(el);
    var full = {
      size: parseFloat(style.fontSize),
      line: parseFloat(style.lineHeight) || 0,
      spacing: parseFloat(style.letterSpacing) || 0
    };
    var floor = Math.min(base, full.size);
    var room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (gutter > 0 && room > 0) {
      floor = Math.floor(floor * room / (room + gutter) * 10) / 10;
    }
    el.style.whiteSpace = 'nowrap';
    var range = document.createRange();
    range.selectNodeContents(el);
    var words = range.getBoundingClientRect().width / (el.getBoundingClientRect().width / el.offsetWidth || 1);
    el.style.whiteSpace = '';

    if (!(room > 0) || words < room - 2) {
      return;
    }
    var size = Math.max(Math.min(Math.floor(full.size * room / words * 10), Math.round(full.size * 10) - 1) / 10, floor);
    titleSize(el, full, size);

    if (size > floor && titleLines(el, style) > 1) {
      var high = size;
      size = floor;
      titleSize(el, full, floor);
      if (titleLines(el, style) <= 1) {
        while (high - size > 0.15) {
          var mid = Math.round((size + high) * 5) / 10;
          titleSize(el, full, mid);
          if (titleLines(el, style) > 1) {
            high = mid;
          } else {
            size = mid;
          }
        }
        titleSize(el, full, size);
      }
    }
  }

  function titleWatch(el) {
    if (!titlesWatch) {
      return;
    }
    var options = {childList: true, characterData: true, subtree: true};
    titlesWatch.observe(el, options);
    var row = el.closest('.cell--value');
    var trail = row ? row.querySelector('.cell-trail') : null;
    if (trail) {
      titlesWatch.observe(trail, options);
    }
  }

  function titlesWatchStart() {
    if (typeof MutationObserver !== 'function') {
      return;
    }
    titlesWatch = new MutationObserver(function() {
      titlesFit();
    });
    var titles = titlesFound().titles;
    for (var i = 0; i < titles.length; i++) {
      titleWatch(titles[i]);
    }
  }

  function tilesWatchStart() {
    var titles = tileTitles();
    if (!titles.length || typeof MutationObserver !== 'function') {
      return;
    }
    tilesWatch = new MutationObserver(function() {
      tilesShape();
    });
    for (var i = 0; i < titles.length; i++) {
      tilesWatch.observe(titles[i], {childList: true, characterData: true, subtree: true});
    }
  }

  function pageShape() {
    noteHome();
    tilesShape();
    wasFit();
    titlesFit();
  }

  var pageSeen = null;
  var pageObserver = null;

  function pageCarry() {
    var screen = document.querySelector('.screen');
    if (!screen || screen === pageSeen) {
      return;
    }
    pageSeen = screen;

    var root = document.documentElement;
    applyBridgeClasses();
    if (visits > 0) {
      root.classList.add('pm-launched');
    }
    if (prizeSwapComing) {
      root.classList.add('pm-swap');
      if (prizeSwap) {
        root.classList.add('pm-swap-all');
        if (prizeSwap.on) {
          root.classList.add('pm-swap-on');
        }
      }
    }
    pageShape();
    piecesKeep();
    if (window.Premium3D) {
      window.Premium3D.mount(document);
    }
    if (window.PremiumFx && window.PremiumFx.carry) {
      window.PremiumFx.carry(document);
    }
    heroTurn();
    calmArrive();
    pageWatch();
  }

  var LINK_ROUTES = {
    home: 'home',
    plans: 'subscription',
    premium: 'subscription',
    subscription: 'subscription',
    upgrade: 'subscription',
    gift: 'gift',
    gift_premium: 'gift',
    stars: 'stars',
    gift_stars: 'stars/gift',
    stars_gift: 'stars/gift',
    giveaway: 'giveaway/premium',
    giveaway_premium: 'giveaway/premium',
    giveaway_stars: 'giveaway/stars',

    features: 'home',
    renew: 'home',
    grace: 'home'
  };
  var LINK_KEY = 'pm-link';
  var LINK_WAIT_MS = 4000;
  var linkTimer = 0;

  function linkName() {
    var app = webApp();
    var name = app && app.initDataUnsafe ? app.initDataUnsafe.start_param : '';
    if (!name) {
      try {
        name = new URLSearchParams(window.location.search).get('tgWebAppStartParam');
      } catch (error) {}
    }
    name = String(name || '').toLowerCase().replace(/-/g, '_');
    return LINK_ROUTES[name] ? name : '';
  }

  function linkLaunch(name) {
    var app = webApp();
    return name + ':' + ((app && app.initDataUnsafe && app.initDataUnsafe.auth_date) || '');
  }

  function linkRoute(name) {
    var screen = document.querySelector('.screen[data-route]');
    var here = screen ? screen.getAttribute('data-route') : '';
    var route = LINK_ROUTES[name];
    if ((name === 'renew' || name === 'grace') && !document.querySelector('.home--grace')) {
      route = 'subscription';
    }
    return here === 'home' && route !== 'home' ? route : '';
  }

  function linkWaiting() {
    var name = linkName();
    if (!name) {
      return '';
    }
    try {
      if (window.sessionStorage.getItem(LINK_KEY) === linkLaunch(name)) {
        return '';
      }
    } catch (error) {}
    return name;
  }

  function linkShow() {
    clearTimeout(linkTimer);
    linkTimer = 0;
    document.documentElement.classList.remove('pm-linking');
  }

  function linkGo(name) {
    try {
      window.sessionStorage.setItem(LINK_KEY, linkLaunch(name));
    } catch (error) {}
    var route = linkRoute(name);
    if (route) {

      document.documentElement.classList.add('pm-linking');
      linkTimer = setTimeout(linkShow, LINK_WAIT_MS);
      openPage('/premiumbot/' + route);
      return;
    }
    linkShow();
    if (name === 'features' && window.PremiumFx && window.PremiumFx.openPerks) {

      linkTimer = setTimeout(window.PremiumFx.openPerks, 900);
    }
  }

  var touchOwn = false;

  function onTouchGuard(event) {
    if (event.type === 'touchstart') {
      touchOwn = !!(event.target && event.target.closest && event.target.closest('.perk-strip.is-live, .chips, .orbit > .icon-tile'));
    }
    if (touchOwn) {
      event.stopPropagation();
    }
    if (event.type === 'touchend' || event.type === 'touchcancel') {
      touchOwn = false;
    }
  }

  var HAS_MARKS = [
    ['pm-strong-picked', '.home--paywall, .subscription--paywall, .subscription--upgrade, .commerce--gift', function(el) {
      return !!el.querySelector('.plan-emphasis--strong .cell-input:checked');
    }],
    ['pm-tab-lead', '.plans .section-body', function(el) {
      var first = el.firstElementChild;
      return !!first && first.classList.contains('cell--plan') && !!hasKid(first, '.plan-tab');
    }],
    ['pm-joined', '.cell--plan', function(el) {
      return hasNext(el, '.plan-lines--one:not(.plan-emphasis--strong)');
    }],
    ['pm-popular', '.pack-grid', function(el) {
      return !!hasKid(el, '.plan-emphasis--strong');
    }],
    ['pm-before-perks', '.section', function(el) {
      return hasNext(el, '.section--perks');
    }],
    ['pm-bar-child', '.home--subscriber, .home--paywall, .subscription--plan', function(el) {
      return !!hasKid(el, '.cta-bar');
    }],
    ['pm-sheet-bar', '.commerce--giveaway', function(el) {
      var sheet = hasKid(el, '.commerce-sheet');
      return !!sheet && !!hasKid(sheet, '.cta-bar');
    }],
    ['pm-bar-shown', '.screen', function(el) {
      return !!el.querySelector('.cta-bar:not([hidden])');
    }],
    ['pm-stage-fill', '.screen', function(el) {
      return !!el.querySelector('.fx-stage--fill');
    }],
    ['pm-legal', '.cta-bar', function(el) {
      return !!hasKid(el, '.cta-legal');
    }],
    ['pm-status-empty', '.commerce--gift .section-footer', function(el) {
      return !!hasKid(el, '.pm-picker-status:empty');
    }],
    ['pm-gw-quiet', '.commerce--giveaway .section-footer', function(el) {
      return !!hasKid(el, '.js-gw-footer[hidden]');
    }],
    ['pm-one-segment', '.segmented', function(el) {
      return !!hasKid(el, '.segment:only-child');
    }],
    ['pm-before-bar', '.commerce--gift.tone-premium .section', function(el) {
      return hasNext(el, '.cta-bar');
    }],
    ['pm-before-footed', '.commerce--giveaway .section', function(el) {
      var next = el.nextElementSibling;
      return !!next && next.matches('.section') && !!next.firstElementChild && next.firstElementChild.matches('.section-footer');
    }],
    ['pm-tile-lead', '.cell', function(el) {
      var lead = hasKid(el, '.cell-lead');
      return !!lead && !!hasKid(lead, '.icon-tile');
    }],
    ['pm-subtitled', '.cell', function(el) {
      var main = hasKid(el, '.cell-main');
      return !!main && !!hasKid(main, '.cell-subtitle:not(:empty)');
    }],
    ['pm-star-lead', '.cell--radio', function(el) {
      var lead = hasKid(el, '.cell-lead');
      return !!lead && !!hasKid(lead, '.star-cluster');
    }],
    ['pm-value-trail', '.cell-trail', function(el) {
      return !!el.querySelector('.value-amount');
    }],
    ['pm-unlocked', '.result-screen, .result-screen .fx-stage--result', function(el) {
      return !!el.querySelector('.section--unlocked');
    }],
    ['pm-before-total', '.screen > *', function(el) {
      return hasNext(el, '.main-total');
    }],
    ['pm-shown-after', '.screen > * > *, .screen > * > * > .section', function(el) {
      for (var next = el.nextElementSibling; next; next = next.nextElementSibling) {
        if (!next.matches('[hidden], .fx-ghost')) {
          return true;
        }
      }
      return false;
    }]
  ];
  var hasObserver = null;

  function hasKid(el, sel) {
    for (var kid = el.firstElementChild; kid; kid = kid.nextElementSibling) {
      if (kid.matches(sel)) {
        return kid;
      }
    }
    return null;
  }

  function hasNext(el, sel) {
    var next = el.nextElementSibling;
    return !!next && next.matches(sel);
  }

  function hasMark() {
    for (var i = 0; i < HAS_MARKS.length; i++) {
      var cls = HAS_MARKS[i][0];
      var all = document.querySelectorAll(HAS_MARKS[i][1]);
      var on = [];
      var j;
      for (j = 0; j < all.length; j++) {
        if (HAS_MARKS[i][2](all[j])) {
          on.push(all[j]);
        }
      }
      var marked = document.querySelectorAll('.' + cls);
      for (j = 0; j < marked.length; j++) {
        if (on.indexOf(marked[j]) < 0) {
          marked[j].classList.remove(cls);
        }
      }
      for (j = 0; j < on.length; j++) {
        if (!on[j].classList.contains(cls)) {
          on[j].classList.add(cls);
        }
      }
    }
  }

  function hasWatch() {
    hasUnwatch();
    if (window.CSS && CSS.supports && CSS.supports('selector(:has(*))')) {
      return;
    }
    hasMark();
    window.addEventListener('change', hasMark);
    window.addEventListener('click', hasMark);
    if (typeof MutationObserver === 'function') {
      hasObserver = new MutationObserver(hasMark);
      hasObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['hidden', 'class']
      });
    }
  }

  function hasUnwatch() {
    window.removeEventListener('change', hasMark);
    window.removeEventListener('click', hasMark);
    if (hasObserver) {
      hasObserver.disconnect();
      hasObserver = null;
    }
  }

  function pageWatch() {
    var screen = document.querySelector('.screen');
    var gone = 0;
    pageSeen = screen;
    clearInterval(pageWatchTimer);
    if (pageObserver) {
      pageObserver.disconnect();
      pageObserver = null;
    }
    if (screen && typeof MutationObserver === 'function') {
      pageObserver = new MutationObserver(pageCarry);
      for (var node = screen.parentNode; node && node !== document.documentElement; node = node.parentNode) {
        pageObserver.observe(node, { childList: true });
      }
    }
    pageWatchTimer = setInterval(function() {
      loaderPlain();
      gone = screen && screen.isConnected ? 0 : gone + 1;
      if (gone > 1) {
        cleanup();
      }
    }, 1000);
    hasWatch();
  }

  var LAUNCH_KEY = 'pm-launch';

  var LAUNCH_FADE_MS = 100;

  var LAUNCH_IOS_OWN_MS = 600;
  var LAUNCH_IOS_FADE_MS = 200;

  var LAUNCH_ASK_MS = 700;
  var LAUNCH_SETTLE_MS = 20;
  var LAUNCH_MAX_MS = 2000;

  var LAUNCH_RISE_MS = 960;
  var LAUNCH_STAND_MS = 250;

  var LAUNCH_COLORS_MS = 140;
  var LAUNCH_COLORS = ['web_app_set_header_color', 'web_app_set_background_color', 'web_app_set_bottom_bar_color'];
  var launch = null;
  var clientPost = null;

  var slideUntil = 0;
  var slideTimer = 0;

  function slideMs() {
    var app = webApp();
    return app && (app.platform === 'android' || app.platform === 'android_x') ? 280 : 400;
  }

  function launchStill() {
    var root = document.documentElement;
    root.style.transition = 'none';

    void root.offsetHeight;
    root.style.transition = '';
  }

  function slideInset(kind) {
    return function() {
      var app = webApp();
      var inset = app && app[kind];
      if (!inset || Date.now() < slideUntil || (inset.top > 0) !== !!app.isFullscreen) {
        return;
      }
      document.documentElement.style.transition = 'none';
      setTimeout(launchStill, 0);
    };
  }

  function slideOn() {
    slideUntil = Date.now() + slideMs() + 100;
    clearTimeout(slideTimer);
    slideTimer = setTimeout(slideLight, slideMs() + 100);
  }

  function slideLight() {
    var fx = window.PremiumFx;
    if (fx && fx.layoutLight) {
      fx.layoutLight();
    }
  }

  function launchRide(tries) {
    var app = webApp();
    var root = document.documentElement;
    var style = getComputedStyle(root);
    var share = parseFloat(style.getPropertyValue('--pm-fs-run'));
    var half = parseFloat(style.getPropertyValue('--pm-view-run'));
    var full = app && app.viewportHeight / 2;

    if (!launch || launch.gone || !app || !app.isFullscreen || !(share >= 0) || !(half > 0) || !(full > 0)) {
      return;
    }
    if (share > 0.02 && share < 0.98) {
      var ride = full - (half - full * share) / (1 - share) - 28;
      if (ride > 0 && ride < 80) {
        root.style.setProperty('--pm-ride', ride.toFixed(2));
      }
    } else if (share <= 0.02 && tries > 0) {

      requestAnimationFrame(function() {
        launchRide(tries - 1);
      });
    }
  }

  function launchTones(app, view) {
    var hex = /^#[0-9a-f]{6}$/i;
    var theme = app.themeParams || {};
    var dark = app.colorScheme === 'dark';
    var given = {};
    try {
      given = JSON.parse(view.initParams.tgWebAppDefaultColors || '{}') || {};
    } catch (error) {}
    var first = dark ? given.bg_dark_color : given.bg_color;
    var head = dark ? given.header_dark_color : given.header_color;
    var began = hex.test(first) ? first : theme.bg_color;
    var ground = app.backgroundColor;
    if (!hex.test(ground) || !hex.test(began)) {
      return null;
    }
    var base = began;

    if (!hex.test(first) && app.platform === 'ios' && base === '#000000' && hex.test(theme.section_bg_color)) {
      base = theme.section_bg_color;
    }
    var lit = (0.2126 * parseInt(base.substr(1, 2), 16) + 0.7152 * parseInt(base.substr(3, 2), 16) + 0.0722 * parseInt(base.substr(5, 2), 16)) / 255 > 0.705;
    var headBegan = hex.test(head) ? head : theme.bg_color;
    var headSpoken = String(app.headerColor).toLowerCase() !== String(headBegan).toLowerCase();
    return {
      ground: ground,
      ink: mixHex(base, lit ? '#000000' : '#ffffff', hex.test(first) || lit ? 0.06 : 0.1),
      prime: hex.test(head) || headSpoken ? null : { color_key: 'bg_color' },
      spoken: headSpoken || ground.toLowerCase() !== began.toLowerCase()
    };
  }

  function launchStand() {
    var mark = document.querySelector('.fx-stage .pm-mark[data-icon3d]');
    var ms = mark ? parseFloat(getComputedStyle(mark).animationDuration) * 260 : 0;
    return ms > 0 ? Math.min(ms, LAUNCH_STAND_MS) : LAUNCH_STAND_MS;
  }

  function launchRisen() {
    if (typeof document.getAnimations !== 'function') {
      return Infinity;
    }
    var runs = document.getAnimations();
    var ms = 0;
    for (var i = 0; i < runs.length; i++) {
      if (runs[i].animationName === 'fx-mark-rise') {
        ms = Math.max(ms, Number(runs[i].currentTime) || 0);
      }
    }
    return ms;
  }

  function launchPin() {
    var root = document.documentElement;
    var style = getComputedStyle(root);
    var names = ['--pm-icon-y', '--pm-icon-scale'];
    if (/(^| )platform-/.test(root.className) || !(launchRisen() > 0)) {
      return;
    }
    for (var i = 0; i < names.length; i++) {
      root.style.setProperty(names[i], style.getPropertyValue(names[i]));
    }
    setTimeout(function() {
      for (var i = 0; i < names.length; i++) {
        root.style.removeProperty(names[i]);
      }
    }, LAUNCH_RISE_MS + 40);
  }

  function launchTake() {

    document.documentElement.setAttribute('data-pm-start', '');
    var app = webApp();
    var view = window.Telegram && window.Telegram.WebView;
    var root = document.documentElement;
    var cur = document.currentScript;

    var first = !!(app && view && typeof view.postEvent === 'function' && /[#&]tgWebApp(Data|Version)=/.test(window.location.hash));
    var again = false;
    var fresh = first;
    if (first) {

      var id = String((app.initDataUnsafe && app.initDataUnsafe.auth_date) || 1);
      try {
        again = window.sessionStorage.getItem(LAUNCH_KEY) === id;
        if (!again) {
          window.sessionStorage.setItem(LAUNCH_KEY, id);
          window.sessionStorage.removeItem(NAV_KEY);
        }
        fresh = !again;
      } catch (error) {
        fresh = false;
      }
    }

    var sliding = first && !again && app.isFullscreen && !(view.initParams && view.initParams.tgWebAppFullscreen);
    if (sliding) {
      slideOn();
    } else if (view) {
      launchStill();
    }
    if (app && app.onEvent) {

      try {
        app.onEvent('fullscreenChanged', slideOn);
        app.onEvent('safeAreaChanged', slideInset('safeAreaInset'));
        app.onEvent('contentSafeAreaChanged', slideInset('contentSafeAreaInset'));
      } catch (error) {}
    }

    var tones = !fresh || document.readyState === 'complete' || ('currentScript' in document && (!cur || cur.async)) ? null : launchTones(app, view);
    if (!tones) {
      return;
    }
    var now = Date.now();
    var timing = window.performance && window.performance.timing;

    var born = (timing && Math.max(timing.responseStart || 0, timing.navigationStart || 0)) || now;
    var ios = app.platform === 'ios';

    var spoken = window._initOnce === true || tones.spoken;
    var own = ios ? now - born - LAUNCH_IOS_OWN_MS : -1;
    if (own >= LAUNCH_IOS_FADE_MS || ((spoken || own >= 0) && launchRisen() > 200)) {
      return;
    }
    launch = {
      start: now,

      shown: spoken ? now : own >= 0 ? born + LAUNCH_IOS_OWN_MS : 0,

      own: ios ? born + LAUNCH_IOS_OWN_MS : 0,

      settle: sliding ? now + slideMs() + LAUNCH_SETTLE_MS : 0,

      ready: spoken ? 2 : 0,
      colors: {},
      prime: tones.prime,

      init: false,
      away: false,
      gone: false,
      timer: 0
    };
    root.style.setProperty('--pm-veil-ground', tones.ground);
    root.style.setProperty('--pm-veil-ink', tones.ink);

    root.setAttribute('data-pm-launch', 'hold');
    clientPost = view.postEvent;
    view.postEvent = launchPost;
    if (app.onEvent) {
      try {
        app.onEvent('fullscreenChanged', launchSwitch);
        app.onEvent('fullscreenFailed', launchSteady);
      } catch (error) {}
    }
    if (!launch.own) {
      window.addEventListener('load', launchLoaded);
    }
    if (sliding && spoken && ios) {
      launchRide(8);
    }
    launchTick();
  }

  function launchPost(type, callback, data) {
    var state = launch;
    if (state) {
      if (LAUNCH_COLORS.indexOf(type) >= 0) {

        state.colors[type] = data;
        if (typeof callback === 'function') {
          callback();
        }
        return;
      }
      if (!state.gone && type === 'web_app_ready' && state.ready < 2) {
        if (!state.ready) {
          state.ready = 1;

          setTimeout(launchTick, 0);
        }
        if (typeof callback === 'function') {
          callback();
        }
        return;
      }
      if (!state.gone && type === 'web_app_request_fullscreen') {
        state.settle = Date.now() + LAUNCH_ASK_MS;
      }
    }
    return clientPost.apply(this, arguments);
  }

  function launchLoaded() {
    if (launch && !launch.shown) {
      launch.shown = Date.now();
      launchTick();
    }
  }

  function launchSteady() {
    if (launch && !launch.gone) {
      launch.settle = 0;
      launchTick();
    }
  }

  function launchSwitch() {
    var app = webApp();
    if (!launch || launch.gone) {
      return;
    }
    launch.settle = Date.now() + slideMs() + LAUNCH_SETTLE_MS;
    if (launch.shown && app && app.platform === 'ios' && app.isFullscreen) {
      requestAnimationFrame(function() {
        launchRide(8);
      });
    }
    launchTick();
  }

  function launchTick() {
    var state = launch;
    if (!state || state.gone) {
      return;
    }
    clearTimeout(state.timer);
    var now = Date.now();
    if (state.own && !state.shown && now >= state.own) {
      state.shown = state.own;
    }

    if (state.ready === 1 && (state.shown || now >= state.settle)) {
      state.ready = 2;
      state.shown = state.shown || now;
      clientPost.call(window.Telegram.WebView, 'web_app_ready');
    }

    var go = Math.min(state.shown && !state.away ? Math.max(state.shown + LAUNCH_FADE_MS, state.settle - launchStand()) : Infinity, state.start + LAUNCH_MAX_MS);
    if (now >= go) {
      launchGo();
      return;
    }
    var next = Math.min(go, state.ready === 1 ? state.settle : Infinity, state.own && !state.shown ? state.own : Infinity);
    state.timer = setTimeout(launchTick, Math.max(0, next - now));
  }

  function launchGo() {
    var state = launch;
    var app = webApp();
    var root = document.documentElement;
    var still = reducedMotion() || root.classList.contains('fx-reduce');
    clearTimeout(state.timer);
    window.removeEventListener('load', launchLoaded);
    if (app && app.offEvent) {
      try {
        app.offEvent('fullscreenChanged', launchSwitch);
        app.offEvent('fullscreenFailed', launchSteady);
      } catch (error) {}
    }
    if (state.ready === 1) {

      state.ready = 2;
      clientPost.call(window.Telegram.WebView, 'web_app_ready');
    }
    state.gone = true;
    if (still) {
      root.removeAttribute('data-pm-launch');
    } else {
      root.setAttribute('data-pm-launch', 'out');
    }

    void root.offsetHeight;
    try {
      if (state.init) {
        init();
      }
    } finally {

      var bare = function() {
        root.removeAttribute('data-pm-launch');
        root.style.removeProperty('--pm-veil-ground');
        root.style.removeProperty('--pm-veil-ink');
        root.style.removeProperty('--pm-ride');
      };
      if (still) {
        bare();
        launchColors();
      } else {
        state.timer = setTimeout(launchColors, LAUNCH_COLORS_MS);
        setTimeout(bare, LAUNCH_RISE_MS + 40);
      }
    }
  }

  function launchColors() {
    var state = launch;
    var view = window.Telegram.WebView;
    launch = null;
    for (var i = 0; i < LAUNCH_COLORS.length; i++) {
      var data = state.colors[LAUNCH_COLORS[i]];
      if (data) {
        if (!i && state.prime) {
          clientPost.call(view, LAUNCH_COLORS[i], false, state.prime);
        }
        clientPost.call(view, LAUNCH_COLORS[i], false, data);
      }
    }

    colorSent = Date.now();
  }

  function cleanup() {
    var app = webApp();
    pageToken++;
    clearInterval(pageWatchTimer);
    pageWatchTimer = 0;
    hasUnwatch();
    clearTimeout(pieceTimer);
    if (pageObserver) {
      pageObserver.disconnect();
      pageObserver = null;
    }
    if (tilesWatch) {
      tilesWatch.disconnect();
      tilesWatch = null;
    }
    if (titlesWatch) {
      titlesWatch.disconnect();
      titlesWatch = null;
    }

    if (!prizeSwapComing) {
      prizeSwapDrop();
    }
    stopPicker();
    giveUpInvoice();
    hideMainButton();
    unbindAll();
    clearMessage();
    releasePress();
    if (colorFrame) {
      cancelAnimationFrame(colorFrame);
      colorFrame = 0;
    }
    clearTimeout(colorTimer);
    colorTimer = 0;
    ctaCopy = null;
    if (stageWatch) {
      stageWatch.disconnect();
      stageWatch = null;
    }
    pageColors = null;
    if (app && app.offEvent) {
      try {
        app.offEvent('themeChanged', applyBridgeClasses);
      } catch (error) {}
    }
    if (window.PremiumLottie) {
      window.PremiumLottie.destroy();
    }
    if (window.Premium3D) {
      window.Premium3D.destroy();
    }
    if (window.PremiumFx) {
      window.PremiumFx.destroy();
    }
  }

  function init() {
    cleanup();
    loaderPlain();
    applyBridgeClasses();
    rootFit();
    planPercentInline();
    var app = webApp();
    var i;

    var from = navArrived;
    navArrived = null;

    if (visits > 0 || from) {
      document.documentElement.classList.add('pm-launched');
    }

    if (barKept || (from && from.bar)) {
      var bars = document.querySelectorAll('.cta-bar');
      for (i = 0; i < bars.length; i++) {
        bars[i].classList.add('is-kept');
      }
    }

    var link = visits > 0 ? '' : linkWaiting();
    if (visits > 0) {
      linkShow();
    }
    if (from && from.swap && !prizeSwap) {
      prizeSwap = { layer: null, under: [], parts: from.swap.parts || [], pay: null, paySign: from.swap.paySign, title: null, words: null, way: from.swap.way, timer: 0 };
    }
    if (prizeSwapComing) {
      prizeSwapComing = false;

      document.documentElement.classList.add('pm-swap');
      if (prizeSwap) {
        document.documentElement.classList.add('pm-swap-all');
        if (prizeSwap.on) {
          document.documentElement.classList.add('pm-swap-on');
        }
      }
    } else {
      for (i = 0; i < PRIZE_SWAP_CLASSES.length; i++) {
        document.documentElement.classList.remove(PRIZE_SWAP_CLASSES[i]);
      }
    }

    pageShape();
    tilesWatchStart();
    titlesWatchStart();

    piecesKeep();
    var held = visits === 0 && !from ? launchHold() : 0;
    if (app && app.onEvent) {

      try {
        app.onEvent('themeChanged', applyBridgeClasses);
      } catch (error) {}
    }
    var pressEvents = ['pointerdown', 'pointerup', 'pointercancel', 'pointerleave', 'keydown', 'keyup', 'blur'];
    for (i = 0; i < pressEvents.length; i++) {
      on(document, pressEvents[i], onPress, true);
    }

    on(document, 'click', onTapHaptic, true);
    on(document, 'click', onPieceTap, true);
    on(document, 'click', onPrizeSwitch, true);
    on(document, 'click', onLinkClick);
    on(window, 'scroll', onPageScroll);
    on(window, 'resize', ctaFit);
    on(window, 'resize', tilesShape);
    on(window, 'resize', wasFit);
    on(window, 'resize', titlesFit);

    on(document.fonts, 'loadingdone', titlesFit);
    on(document.fonts, 'loadingdone', tilesShape);
    on(window, 'resize', piecesSoon);
    on(window, 'pageshow', planSync);
    on(window, 'pagehide', navLeave);
    var touchEvents = ['touchstart', 'touchmove', 'touchend', 'touchcancel'];
    for (i = 0; i < touchEvents.length; i++) {
      on(document, touchEvents[i], onTouchGuard, true);
    }
    bind('.js-invoice', 'click', function() {
      if (this.getAttribute('aria-disabled') === 'true' || this.getAttribute('aria-busy') === 'true') {
        return;
      }
      var flow = this.getAttribute('data-result-flow') || inferResultFlow();
      openInvoice(this.getAttribute('data-invoice-url'), flow, this);
    });
    bind('.js-request-peer', 'click', function() {
      if (this.getAttribute('aria-busy') !== 'true') {
        startPicker(this.getAttribute('data-peer-flow'), this.getAttribute('data-peer-chat-type'), this);
      }
    });
    bind('.js-telegram-link', 'click', function() {
      var appInstance = webApp();
      if (appInstance) {
        appInstance.openTelegramLink(this.getAttribute('data-telegram-url'));
      }
    });
    bind('.js-plan-option', 'change', function() {
      planApply(this);
      hapticSelection();
    });
    bind('.js-gw-dur', 'change', function() {
      giveawayUpdate();
      hapticSelection();
    });
    bind('.js-gw-users', 'change', function() {
      giveawayUpdate();
      hapticSelection();
    });
    bind('.js-show-more', 'click', function() {
      showMorePacks(this);
    });
    if (!ctaInit()) {
      resultButtonInit();
    }
    planSync();
    giveawayUpdate();
    localizeDates();

    var title = document.querySelector('.hero-title, .screen-title');
    visits++;
    if (title && visits > 1) {
      title.focus({preventScroll: true});
    }
    if (window.PremiumLottie) {
      window.PremiumLottie.mount(document);
    }
    if (window.Premium3D) {
      window.Premium3D.mount(document, !!from);
    }
    if (window.PremiumFx) {

      window.PremiumFx.mount(document, !!from);
      if (held && window.PremiumFx.late) {
        window.PremiumFx.late(held);
      }
    }
    heroTurn();
    calmArrive();
    if (window.Aj && typeof window.Aj.onUnload === 'function') {
      window.Aj.onUnload(pageLeave);
    }
    pageWatch();
    prizeSwapRun();
    piecesSoon();

    var token = pageToken;
    setTimeout(function() {
      loaderPlain();
      if (token === pageToken) {
        matchPageColors();
      }
    }, 0);
    var docked = document.querySelectorAll('.cta-bar');
    barKept = false;
    for (i = 0; i < docked.length; i++) {
      barKept = barKept || docked[i].getClientRects().length > 0;
    }
    if (link) {
      linkGo(link);
    }
  }

  function inferResultFlow() {
    var screen = document.querySelector('.screen[data-route]');
    var route = screen ? screen.getAttribute('data-route') : '';
    if (route === 'stars') {
      return 'stars';
    }
    if (route === 'stars/gift') {
      return 'stars_gift';
    }
    if (route === 'giveaway/premium') {

      var both = document.querySelector('[data-prize-both]');
      return both && both.getAttribute('data-prize-both') === 'stars' ? 'stars_giveaway' : 'premium_giveaway';
    }
    if (route === 'giveaway/stars') {
      return 'stars_giveaway';
    }
    if (route === 'gift') {
      return 'gift';
    }
    return 'premium';
  }

  function start() {
    if (launch && !launch.gone) {

      applyBridgeClasses();
      var link = launch.init ? '' : linkWaiting();
      launch.init = true;
      launch.away = !!(link && linkRoute(link));
      if (launch.away) {
        linkGo(link);
      }
      launchTick();
      return;
    }
    init();
  }

  launchTake();
  if (!launch) {
    launchPin();
  }

  applyBridgeClasses();

  if (linkWaiting() && linkRoute(linkWaiting())) {
    document.documentElement.classList.add('pm-linking');
  }

  var navArrived = navArrive();
  if (navArrived) {
    document.documentElement.classList.add('pm-launched');
  }
  if (navArrived && navArrived.swap) {
    document.documentElement.classList.add('pm-swap', 'pm-swap-all');
    prizeSwapComing = true;
  }
  if (navArrived && navArrived.pieces && navArrived.pieces.length) {
    pieceSigns = { screen: null, until: navArrived.t + NAV_FRESH_MS, set: {} };
    for (var piece = 0; piece < navArrived.pieces.length; piece++) {
      pieceSigns.set[navArrived.pieces[piece]] = 1;
    }
  }

  return {
    init: start,
    openInvoice: openInvoice,
    startPicker: startPicker,
    cleanup: cleanup
  };
})();
