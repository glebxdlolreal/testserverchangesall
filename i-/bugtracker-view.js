var BtView = (function() {
  var button, icon, pending = null, pendingTimer, waitingSave = false, watching = false, morphStarted = null, navigationId = 0;

  function boardMode() { return button.getAttribute('aria-pressed') == 'true'; }
  function reducedMotion() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function resumeMorph() {
    var elapsed = morphStarted === null ? 420 : performance.now() - morphStarted;
    icon.classList.toggle('bt-view-morph', elapsed < 420);
    icon.style.setProperty('--bt-view-delay', -elapsed + 'ms');
  }
  function setMode(board, animate) {
    var now = performance.now(), elapsed = morphStarted === null ? 420 : Math.min(420, now - morphStarted);
    icon.setAttribute('data-board', board ? 'false' : 'true');
    morphStarted = animate && !reducedMotion() ? now - (420 - elapsed) : null;
    resumeMorph();
  }
  function transition(update, entering, survivor) {
    var root = document.documentElement;
    function mark(board, anchor) {
      BtMotion.name(document.querySelector('#header-panel'), 'bt-motion-header');
      var columns = document.querySelectorAll('.bt-board-column'), search;
      if (board) {
        for (var i = 0; i < columns.length; i++) {
          BtMotion.name(columns[i], 'bt-motion-column-' + i);
          root.style.setProperty('--bt-motion-x-' + i, ((columns.length - 1) / 2 - i) * 12 + 'px');
        }
        search = (anchor || columns[0]);
        search = search && search.querySelector('.bt-select-query > .select');
      } else {
        search = document.querySelector('.bt-search-header .bt-select-query > .select');
        BtMotion.name(document.querySelector('.bt-search-header .bt-search-tabs'), 'bt-motion-tabs');
        BtMotion.name(document.querySelector('main .cd-content'), 'bt-motion-content');
      }
      BtMotion.search(search, 'bt-motion-search');
    }
    BtMotion.run(function() {
      setMode(entering, true);
      update();
    }, {
      type: entering ? 'enter' : 'exit',
      before: function() { mark(!entering, survivor); },
      after: function() { mark(entering); },
      done: function() {
        for (var i = 0; i < 4; i++) root.style.removeProperty('--bt-motion-x-' + i);
      }
    });
  }
  function availability() {
    if (button) button.parentNode.hidden = !Board.available();
  }

  function updateLink() {
    if (!button || Aj.state.isWebApp) return;
    if (boardMode()) {
      if (Aj.globalState.boardNative) button.href = Aj.globalState.boardNative.url;
    } else if (document.querySelector('.bt-main-search-form')) {
      var url = new URL(Filters.getFormHref(Filters.getFormParams()), location.href);
      url.searchParams.set('view', 'board');
      button.href = url.href;
    }
  }

  function navigate(e) {
    updateLink();
    e.stopPropagation();
    if (e.button > 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || Aj.state.isWebApp) return;
    e.preventDefault();
    navigateTo(button.href);
  }

  function navigateTo(href, onCommit, flushed, survivor) {
    if (!Board.available() || pending !== null || waitingSave || BtMotion.busy()) return false;
    if (!flushed) {
      var source = waitingSave = button;
      Board.flushSettings(function(ok) {
        if (waitingSave !== source) return;
        waitingSave = false;
        if (ok && source.isConnected && source === button) navigateTo(href, onCommit, true, survivor);
      });
      return true;
    }
    var entering = pending = !boardMode(), request = ++navigationId, requestButton = button;
    if (pending) {
      var nativeUrl = new URL(href);
      nativeUrl.searchParams.delete('view');
      Aj.globalState.boardNative = {url: nativeUrl.href, scrollTop: $(window).scrollTop(), gutter: window.innerWidth - document.documentElement.clientWidth};
    }
    button.setAttribute('aria-busy', 'true');
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(function() {
      pending = null;
      button.removeAttribute('aria-busy');
      delete Aj.globalState.boardReturn;
      delete Aj.globalState.boardEntering;
      setMode(boardMode(), false);
    }, 5000);
    Aj.locationWithTransition(href, false, function(update) {
      if (request !== navigationId || requestButton !== button || !requestButton.isConnected) return;
      pending = entering;
      transition(function() {
        if (entering) Aj.globalState.boardEntering = true;
        else Aj.globalState.boardReturn = true;
        if (onCommit) onCommit();
        update();
      }, entering, survivor);
    });
    return true;
  }

  function exitToList(params, onCommit, survivor) {
    if (!button || !boardMode() || Aj.state.isWebApp) return false;
    var path = params.type == 'my' || params.type == 'kb' ? '/' + params.type : '/', url = new URL(path, location.href);
    for (var key in params) url.searchParams.set(key, params[key]);
    return navigateTo(url.href, function() {
      Aj.globalState.boardNative = Object.assign({}, Aj.globalState.boardNative, {url: url.href, scrollTop: 0});
      onCommit();
    }, false, survivor);
  }

  function init() {
    if (Aj.state.isWebApp) return;
    var next = document.querySelector('.bt-view-toggle');
    if (!next || next === button) return;
    waitingSave = false;
    button = next;
    var freshIcon = button.querySelector('.bt-view-icon'), continuing = pending === boardMode();
    if (icon && continuing) {
      freshIcon.parentNode.replaceChild(icon, freshIcon);
      resumeMorph();
    } else {
      icon = freshIcon;
      morphStarted = null;
    }
    pending = null;
    button.removeAttribute('aria-busy');
    clearTimeout(pendingTimer);
    button.addEventListener('click', navigate);
    button.addEventListener('pointerdown', updateLink);
    button.addEventListener('keydown', function(e) {
      if (e.key == ' ') {
        if (e.repeat) e.preventDefault();
        else navigate(e);
      }
    });
    if (boardMode()) updateLink();
    availability();
    if (!watching) {
      Board.desktop.addListener(availability);
      watching = true;
    }
  }

  return {init: init, updateLink: updateLink, exitToList: exitToList, isPending: function() { return pending !== null || !!waitingSave; }};
})();
