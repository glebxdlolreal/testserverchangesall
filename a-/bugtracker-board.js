var BtMotion = (function() {
  var active = null, reveals = [];
  function reduced() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }

  function name(element, value) {
    if (!element || !active) return;
    var names = active.names;
    for (var i = 0; i < names.length; i++) if (names[i].element === element) return;
    names.push({element: element, name: element.style.viewTransitionName,
      marker: element.getAttribute('data-bt-motion-name')});
    element.style.viewTransitionName = value;
    element.setAttribute('data-bt-motion-name', value);
  }

  function restore(record) {
    record.names.forEach(function(item) {
      item.element.style.viewTransitionName = item.name;
      if (item.marker === null) item.element.removeAttribute('data-bt-motion-name');
      else item.element.setAttribute('data-bt-motion-name', item.marker);
    });
    record.names = [];
    record.styles.forEach(function(key) { document.documentElement.style.removeProperty(key); });
  }

  function search(element, key) {
    if (!element || element.getAttribute('data-bt-motion-name') === key) return;
    var style = getComputedStyle(element), root = document.documentElement;
    ['backgroundColor', 'boxShadow', 'borderRadius'].forEach(function(property) {
      var variable = '--' + key + '-' + property;
      active.styles.push(variable);
      root.style.setProperty(variable, style[property]);
    });
    name(element, key);
    name(element.querySelector('.select-enter'), key + '-enter');
    name(element.querySelector('.select-clear'), key + '-clear');
  }

  function reveal(element) {
    if (!element || !element.animate) return;
    var animation = element.animate(reduced() ? [{opacity: 0}, {opacity: 1}] :
      [{opacity: 0, transform: 'translateY(5px)'}, {opacity: 1, transform: 'none'}],
      {duration: reduced() ? 100 : 180, easing: 'cubic-bezier(.22, 1, .36, 1)'});
    reveals.push(animation);
    function done() { var index = reveals.indexOf(animation); if (index >= 0) reveals.splice(index, 1); }
    animation.finished.then(done, done);
  }

  function run(update, options) {
    if (active) return Promise.resolve(false);
    options = options || {};
    var root = document.documentElement, record = active = {names: [], styles: [], committed: false, committing: false, cancelled: false},
        native = !!document.startViewTransition;
    function columns() {
      var elements = options.root.querySelectorAll('.bt-board-column');
      for (var i = 0; i < elements.length; i++) {
        name(elements[i], 'bt-motion-column-' + record.names.filter(function(item) {
          return item.element.classList.contains('bt-board-column');
        }).length);
        if (record.columns.indexOf(elements[i]) >= 0) search(elements[i].querySelector('.bt-select-query > .select'),
          elements[i].style.viewTransitionName.replace('column', 'search'));
      }
    }
    function slot() {
      var current = Array.prototype.slice.call(options.root.querySelectorAll('.bt-board-column')),
          gap = parseFloat(getComputedStyle(options.root).columnGap) || 0, element, from, to, index;
      if (current.length > record.columns.length) {
        element = current.filter(function(node) { return record.columns.indexOf(node) < 0; })[0];
        from = record.rects[record.rects.length - 1];
        from = {left: from.right + gap, top: from.top, width: 0};
        to = element.getBoundingClientRect();
      } else if (current.length < record.columns.length) {
        element = record.columns.filter(function(node) { return current.indexOf(node) < 0; })[0];
        index = record.columns.indexOf(element);
        from = record.rects[index];
        to = current[Math.min(index, current.length - 1)].getBoundingClientRect();
        to = {left: index < current.length ? to.left : to.right + gap, top: to.top, width: 0};
      }
      if (!element) return;
      root.setAttribute('data-bt-motion-slot', element.style.viewTransitionName);
      root.style.setProperty('--bt-motion-slot-from-x', from.left + 'px');
      root.style.setProperty('--bt-motion-slot-from-y', from.top + 'px');
      root.style.setProperty('--bt-motion-slot-from-width', from.width + 'px');
      root.style.setProperty('--bt-motion-slot-to-x', to.left + 'px');
      root.style.setProperty('--bt-motion-slot-to-y', to.top + 'px');
      root.style.setProperty('--bt-motion-slot-to-width', to.width + 'px');
    }
    function complete(ok) {
      if (record.done) return;
      record.done = true;
      restore(record);
      if (active === record) {
        active = null;
        root.removeAttribute('data-bt-motion');
        root.removeAttribute('data-bt-motion-reduced');
        root.removeAttribute('data-bt-motion-slot');
        ['from-x', 'from-y', 'from-width', 'to-x', 'to-y', 'to-width'].forEach(function(key) {
          root.style.removeProperty('--bt-motion-slot-' + key);
        });
      }
      if (options.done) options.done(ok && !record.cancelled);
    }
    function commit() {
      if (record.committed || record.cancelled) return;
      record.committed = record.committing = true;
      try {
        record.result = update();
        if (options.after) options.after();
        if (options.columns) { columns(); slot(); }
      } catch (error) {
        record.error = error;
        throw error;
      } finally {
        record.committing = false;
      }
    }
    record.finish = function(cancel) {
      if (record.committing) return;
      record.cancelled = !!cancel;
      try {
        if (!cancel) commit();
      } finally {
        if (record.transition) record.transition.skipTransition();
        complete(false);
      }
    };
    try {
      root.setAttribute('data-bt-motion', options.type);
      if (reduced()) root.setAttribute('data-bt-motion-reduced', '');
      if (options.before) options.before();
      if (options.columns) {
        record.columns = Array.prototype.slice.call(options.root.querySelectorAll('.bt-board-column'));
        record.rects = record.columns.map(function(element) { return element.getBoundingClientRect(); });
        columns();
      }
      if (!native) {
        commit();
        complete(true);
        reveal(document.querySelector('.bt-board-columns, main .cd-content'));
        return Promise.resolve(record.result);
      }
      record.transition = document.startViewTransition(commit);
    } catch (error) {
      complete(false);
      throw error;
    }
    record.transition.ready.catch(function() {});
    return record.transition.finished.then(function() {
      complete(true);
      return record.result;
    }, function() {
      complete(false);
      if (record.error) throw record.error;
      return record.result;
    });
  }

  function finish(cancel) {
    if (active) active.finish(cancel);
    reveals.splice(0).forEach(function(animation) { animation.cancel(); });
  }
  window.addEventListener('resize', function() { finish(); });
  window.addEventListener('pagehide', function() { finish(true); });
  return {run: run, name: name, search: search, reduced: reduced, reveal: reveal, busy: function() { return !!active; }, finish: finish};
})();

(function($) {
  function motion(update, options) {
    return BtMotion.run(function() {
      Board._motionCommitting = true;
      try { return update(); } finally { Board._motionCommitting = false; }
    }, $.extend({root: Board.$board.find('.bt-board-columns')[0]}, options));
  }

  function copy(value) {
    var result = {}, key;
    if (!value) return result;
    for (key in value) {
      if (value.hasOwnProperty(key)) result[key] = value[key];
    }
    return result;
  }

  function owner() { return Aj.state.boardPreferences && Aj.state.boardPreferences.owner || Aj.state.board && Aj.state.board.storageKey || ''; }

  function signature(columns) {
    return JSON.stringify(columns.map(function(column) {
      var params = {};
      Object.keys(column.params).sort().forEach(function(key) { params[key] = column.params[key]; });
      return params;
    }));
  }

  var Board = {
    active: false,
    desktop: window.matchMedia('(hover: hover) and (pointer: fine)'),
    lists: [],
    nextId: 1,
    settings: null,
    available: function() {
      return !Aj.state.isWebApp && Board.desktop.matches &&
        !/Android|iPhone|iPad|iPod|Mobile|IEMobile|Opera Mini/i.test(navigator.userAgent) &&
        !(/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
    },
    init: function() {
      Board.initSettings();
      if (Aj.state.isWebApp || !Aj.state.board || !$('.bt-container.bt-board-mode .bt-board').length) return;
      if (Board._registered) return;
      Board._registered = true;
      Aj.onLoad(Board.load);
      Aj.onUnload(Board.unload);
    },
    preferences: function() {
      var prefs = Aj.state.boardPreferences, current = Board.settings;
      if (!prefs || !Board.available()) return null;
      if (!current || current.owner != prefs.owner) {
        if (current) clearTimeout(current.timer);
        current = Board.settings = {owner: prefs.owner, source: prefs, enabled: prefs.enabled,
          saved: signature(prefs.columns), queued: null, request: null, changing: false, waiters: []};
      } else if (current.source !== prefs) {
        if (!current.request && !current.queued && !current.changing) {
          current.enabled = prefs.enabled;
          current.saved = signature(prefs.columns);
        }
        current.source = prefs;
      }
      return current;
    },
    initSettings: function() {
      Board.syncSettings();
      $('.bt-board-save-toggle').off('.boardSettings').on('click.boardSettings', function(e) {
        e.preventDefault();
        e.stopPropagation();
        Board.setEnabled(!Board.enabled());
      });
      if (Board._settingsRegistered) return;
      Board._settingsRegistered = true;
      $(window).on('pagehide.boardSettings', Board.pagehide);
      $(document).on('visibilitychange.boardSettings', function() {
        if (document.visibilityState == 'hidden') Board.flushSettings();
      });
    },
    pagehide: function() {
      BtMotion.finish(true);
      if (Board.active) Board.save();
      var settings = Board.preferences();
      if (!settings || !settings.enabled || settings.changing) return;
      clearTimeout(settings.timer);
      var payload = settings.queued || settings.request;
      if (payload && navigator.sendBeacon) {
        navigator.sendBeacon(Aj.apiUrl, new URLSearchParams({method: 'saveBoardColumns', columns: JSON.stringify(payload.columns)}));
      }
    },
    enabled: function() { var settings = Board.preferences(); return !!(settings && settings.enabled); },
    syncSettings: function() {
      var settings = Board.preferences();
      $('.bt-board-save-toggle').attr('aria-checked', settings && settings.enabled ? 'true' : 'false')
        .prop('disabled', !!(settings && settings.changing));
    },
    settingsDone: function(settings, ok) {
      var waiters = settings.waiters;
      settings.waiters = [];
      for (var i = 0; i < waiters.length; i++) waiters[i](ok);
    },
    setEnabled: function(enabled) {
      var settings = Board.preferences();
      if (!settings || settings.changing) return;
      settings.changing = true;
      Board.syncSettings();
      function done(result) {
        if (settings !== Board.preferences()) return Board.settingsDone(settings, false);
        settings.changing = false;
        if (!result.ok) {
          Board.syncSettings();
          Board.settingsDone(settings, false);
          return showAlert(result.error || l('WEB_BOARD_SAVE_SETTINGS_ERROR'));
        }
        settings.enabled = Aj.state.boardPreferences.enabled = result.enabled;
        if (!settings.enabled) { clearTimeout(settings.timer); settings.queued = null; }
        Board.syncSettings();
        if (Board.active) Board.save();
        Board.flushSettings();
      }
      $.ajax(Aj.apiUrl, {type: 'POST', data: {method: 'setBoardSaving', enabled: enabled ? 1 : 0},
        dataType: 'json', xhrFields: {withCredentials: true}, timeout: 10000,
        success: done, error: function() { done({ok: false}); }});
    },
    isActive: function() {
      var board = Aj.state.board;
      return !!(Board.available() && board && $('.bt-container.bt-board-mode .bt-board').length);
    },
    load: function(state) {
      var board = state.board || {}, $board = $('.bt-container.bt-board-mode .bt-board'), configs = Aj.globalState.board,
          prefs = state.boardPreferences || {}, saved = prefs.enabled && prefs.columns;
      if (!Board.available()) {
        $board.closest('.bt-board-mode').hide();
        Aj.setLocation(board.listUrl, true);
        return Aj.location(board.listUrl, true);
      }
      Board.active = true;
      Board.loading = true;
      Board.initSettings();
      Board.$board = $board;
      var native = Aj.globalState.boardNative;
      if (native && native.gutter) $board.closest('.bt-board-mode').addClass('bt-board-gutter');
      Board.lists = [];
      if (Aj.globalState.boardEntering && (!Array.isArray(saved) || !saved.length)) configs = {columns: board.defaultColumns || []};
      else if (Array.isArray(saved) && saved.length && (Aj.globalState.boardEntering || !configs || configs.owner != owner())) configs = {columns: saved};
      else if (!configs || configs.owner != owner()) configs = {columns: board.defaultColumns || []};
      if (!Array.isArray(configs.columns) || configs.columns.length < 1) configs = {columns: board.defaultColumns || []};
      configs.columns = configs.columns.slice(0, 4);
      if (Aj.globalState.boardEntering && !prefs.enabled) {
        var defaults = board.defaultColumns, count = board.hasInitialSearch ? 1 : 2;
        configs.columns = defaults.slice(0, count);
      }
      if (configs.columns.length == 1 && Aj.globalState.boardEntering) configs.columns.push({});
      delete Aj.globalState.boardEntering;
      configs.owner = owner();
      Aj.globalState.board = configs;
      Board.bind();
      Board.makeColumns(configs.columns || []);
      if (!Board.lists.length) Board.addColumn();
      for (var i = 0; i < Board.lists.length; i++) Board.initList(Board.lists[i], configs.columns[i]);
      Board.syncAddButton();
      Board.loading = false;
      Board.save();
    },
    unload: function() {
      BtMotion.finish(true);
      Board._registered = false;
      if (!Board.active) return;
      clearTimeout(Board.mutationTimer);
      Board.flushSettings();
      Board.unbind();
      for (var i = 0; i < Board.lists.length; i++) Board.destroyList(Board.lists[i]);
      Board.lists = [];
      Board.active = false;
      delete Aj.globalState.boardOrigin;
    },
    bind: function() {
      Board.$board.on('submit.board', '.bt-board-search-form', Board.submit);
      Board.$board.on('input.board', '.bt-board-search-form [name=query]', Board.change);
      Board.$board.on('change.board', '.bt-board-search-form input[type=date], .bt-board-search-form input[name=type], .bt-board-search-form input[name=sort]', Board.change);
      Board.$board.on('click.board', '.bt-board-type, .bt-sort-item', Board.anchorChange);
      Board.$board.on('click.board', '.bt-board-close', Board.closeColumn);
      Board.$board.on('click.board', '.bt-board-add', Board.addColumnClick);
      Board.$board.on('click.board', '.bt-board-more', Board.more);
      Board.$board.on('click.board', '.bt-board-retry', Board.retry);
      Board.$board.on('click.board', '.bt-card-row[data-layer]', Board.originClick);
      window.addEventListener('resize', Board.layout);
      Board.desktop.addListener(Board.checkEnvironment);
    },
    unbind: function() {
      Board.$board && Board.$board.off('.board');
      window.removeEventListener('resize', Board.layout);
      Board.desktop.removeListener(Board.checkEnvironment);
    },
    checkEnvironment: function() {
      if (Board.active && !Board.available()) {
        var href = Aj.state.board.listUrl;
        Board.save();
        Board.unload();
        Aj.setLocation(href, true);
        Aj.location(href, true);
      }
    },
    layout: function() {
      var board = Board.$board[0], width = window.innerWidth - board.getBoundingClientRect().width;
      board.style.setProperty('--bt-board-gutter-width', width + 'px');
    },
    makeColumns: function(columns) {
      var $columns = Board.$board.find('.bt-board-columns'), $existing = $columns.children('.bt-board-column'),
          template = document.getElementById('bt-board-column-template'), target = Math.max(2, Math.min(4, columns.length || $existing.length));
      if (!$columns.length) return;
      for (var i = $existing.length; i < target; i++) {
        var $column = template ? $(template.content ? template.content.cloneNode(true) : $(template).html()) : $();
        if (!$column.length) break;
        $columns.append($column);
      }
      while ($columns.children('.bt-board-column').length > target) $columns.children('.bt-board-column').last().remove();
      $columns.children('.bt-board-column').each(function(i) {
        var $column = $(this);
        $column.attr('data-board-index', i);
        if (!Board.listFor($column)) Board.makeList($column);
      });
    },
    addColumnClick: function(e) {
      var button = this, list, $columns = Board.$board.find('.bt-board-columns');
      e.preventDefault();
      if (BtView.isPending() || BtMotion.busy() || Board.lists.length >= 4) return false;
      motion(function() {
        list = Board.addColumn(Board.listFor(button));
        if (list) $columns[0].scrollLeft = list.$column[0].offsetLeft + list.$column.outerWidth() - $columns[0].clientWidth;
      }, {type: 'add', columns: true, done: function(ok) {
        if (!ok || !Board.active || document.activeElement !== button && document.activeElement !== document.body) return;
        var $query = list && list.$form.field('query');
        if ($query && $query[0] && $query[0].isConnected && $query[0].focus) $query[0].focus({preventScroll: true});
      }});
      return false;
    },
    addColumn: function(after) {
      var $columns = Board.$board.find('.bt-board-columns'), template = document.getElementById('bt-board-column-template');
      if (BtView.isPending()) return false;
      if (!Board._motionCommitting && BtMotion.busy()) return false;
      if (!$columns.length || $columns.children('.bt-board-column').length >= 4 || !template) return false;
      var $column = $(template.content ? template.content.cloneNode(true) : $(template).html()), index = after ? Board.lists.indexOf(after) + 1 : Board.lists.length;
      if (after) after.$column.after($column); else $columns.append($column);
      $column = $columns.children('.bt-board-column').eq(index);
      var list = Board.makeList($column);
      Board.lists.pop(); Board.lists.splice(index, 0, list);
      for (var i = 0; i < Board.lists.length; i++) Board.lists[i].$column.attr('data-board-index', i);
      Board.initList(list, false); Board.syncAddButton(); Board.save();
      return list;
    },
    syncAddButton: function() {
      var disabled = Board.$board.find('.bt-board-column').length >= 4;
      Board.$board.find('.bt-board-add').prop('disabled', disabled);
      Board.layout();
    },
    makeList: function($column) {
      var list = {id: 'board-' + Board.nextId++, $column: $column,
        params: {}, offset: 0, loadedDepth: 0, generation: 0, xhr: null, timer: null, loading: false};
      list.$form = $('.bt-board-search-form', $column);
      list.$results = $('.bt-board-results', $column);
      list.$status = $('.bt-board-status', $column);
      list.$more = $('.bt-board-more', $column);
      $column.attr('data-board-id', list.id);
      Board.lists.push(list);
      return list;
    },
    initList: function(list, config) {
      if (!list) return;
      if (!list.$column) list = Board.makeList(list);
      config = config || {};
      list.revealInitial = true;
      list.initializing = true;
      list.params = copy(config.params || {});
      list.scrollTop = config.scrollTop || 0;
      list.loadedDepth = config.loadedDepth || 0;
      list.restoreScroll = list.loadedDepth ? list.scrollTop : null;
      Bugtracker.formInit(list.$form);
      Board.hydrateFilters(list);
      Board.initSelect(list);
      list.$form.on('change.board', 'input[type=date]', Board.dateChange);
      list.$results.on('scroll.board', Board.scroll);
      Board.syncControls(list);
      list.params = Board.readParams(list);
      list.initializing = false;
      list.refreshDepth = list.loadedDepth;
      Board.request(list, false, !!list.loadedDepth);
    },
    initSelect: function(list) {
      var $form = list.$form, $filters = $form.field('filters'), $query = $form.field('query');
      if (!$filters.length || $filters.data('selectControls')) return;
      $filters.initSelect({
        multiSelect: true,
        groupLimits: {s: Aj.state.statusLimit || 1},
        noCloseOnSelect: false,
        searchByLastWord: true,
        selectFullMatch: true,
        $enter: $('.select-enter', $form),
        getData: function() {
          if (!list.queryItems) {
            list.queryItems = [];
            var source = Aj.state.queryValues || [];
            for (var i = 0; i < source.length; i++) list.queryItems.push(copy(source[i]));
          }
          for (var i = 0; i < list.queryItems.length; i++) {
            var item = list.queryItems[i];
            if (item.date_filter && list.params[item.field]) item.selected_name = Filters.formatDateFilterLabel(item.field, list.params[item.field]);
            item._values = [(item.search_name || item.name || '').toLowerCase()];
          }
          return list.queryItems;
        },
        onSelectItem: function(item, controls) {
          if (item.date_filter) {
            var $query = list.$form.field('query'), value = $query.value(), last = value.split(/\s+/).pop();
            if (last) {
              $query.value($.trim(value.substr(0, value.length - last.length)));
              Bugtracker.updateField($query);
              Board.change.call(list.$form[0]);
            }
            Board.openDate(list, item.date_filter, controls); return false;
          }
        },
        onSelectedItemClick: function(item, controls) {
          if (item && item.date_filter) { Board.openDate(list, item.date_filter, controls); return false; }
        },
        onDeleteItem: function(item) {
          if (item && item.date_filter) Board.setDate(list, item.field, '', true);
        },
        onChange: function() { Board.change.call(list.$form.get(0)); },
        onUpdate: function() { Bugtracker.updateField($query); },
        onEnter: function(query) {
          var card_id = Bugtracker.queryCardId(query);
          if (card_id) {
            return Aj.layerLocation('c/' + card_id);
          }
          Board.change.call(list.$form.get(0));
        },
        onClear: function() { Board.change.call(list.$form.get(0)); }
      });
      Bugtracker.updateField($query);
    },
    hydrateFilters: function(list) {
      var $filters = list.$form.field('filters'), params = list.params, source = Aj.state.queryValues || [], values = [], item, val, current;
      if (!$filters.length) return;
      for (var i = 0; i < source.length; i++) {
        item = source[i];
        if (item.date_filter) continue;
        current = params[item.field];
        if (typeof current == 'undefined') continue;
        if (item.group == 's' && Aj.state.statusLimit > 1) continue;
        if ((',' + current + ',').replace(/;/g, ',').indexOf(',' + item.val + ',') != -1 || current == item.val) {
          val = (item.prefix || '') + item.val;
          values.push(val);
        }
      }
      current = params.status;
      if (Aj.state.statusLimit > 1 && typeof current != 'undefined' && current !== '') {
        var statusValues = String(current).split(','), statusMap = {};
        for (var i = 0; i < source.length; i++) {
          item = source[i];
          if (item.group == 's') statusMap[item.val] = item;
        }
        for (var i = 0; i < statusValues.length; i++) {
          item = statusMap[statusValues[i]];
          if (item) values.push((item.prefix || '') + item.val);
        }
      }
      if (params.date_from) values.push('d:from');
      if (params.date_to) values.push('d:to');
      $filters.attr('data-value', values.join(';'));
    },
    syncControls: function(list) {
      var params = list.params, key, $form = list.$form;
      for (key in params) {
        if (!params.hasOwnProperty(key) || key == 'offset') continue;
        var $field = $form.field(key);
        if ($field.length && key != 'filters') {
          if (key == 'date_from' || key == 'date_to') $field.trigger('selectval', [params[key]]);
          else $field.val(params[key]);
        }
      }
      Board.syncCategory(list);
      Board.syncSort(list);
    },
    syncCategory: function(list) {
      var $items = $('.bt-board-type', list.$form), value = list.$form.field('type').val() || '';
      if (!$items.filter(function() { return $(this).attr('data-value') == value; }).length) value = '';
      list.$form.field('type').val(value);
      $items.removeClass('selected').removeAttr('aria-current').filter(function() { return $(this).attr('data-value') == value; }).addClass('selected').attr('aria-current', 'true');
    },
    syncSort: function(list) {
      var $sort = list.$form.field('sort'), value = ($sort.val() || 'rate').replace(/-desc$/, ''), $wrap = $('.bt-sort-wrap', list.$column), base;
      if (!/^(rate|time)(-asc)?$/.test(value)) value = 'rate';
      $sort.val(value);
      base = value.replace(/-asc$/, '');
      $wrap.attr('data-value', value).data('value', value);
      var $items = $('.bt-sort-item', $wrap), $selected = $items.removeClass('selected').removeAttr('title').filter(function() { return $(this).attr('data-value') == base; }).addClass('selected');
      $selected.attr('title', l(/-asc$/.test(value) ? 'WEB_BOARD_SORT_ASCENDING' : 'WEB_BOARD_SORT_DESCENDING', {sort: $selected.text()}));
    },
    anchorChange: function(e) {
      e.preventDefault();
      var list = Board.listFor(this), $anchor = $(this), value = $anchor.attr('data-value');
      if (!list || typeof value == 'undefined') return false;
      if ($anchor.hasClass('bt-board-type')) {
        if ((list.$form.field('type').val() || '') == value) return false;
        list.$form.field('type').val(value);
        Board.syncCategory(list);
      } else {
        var $sort = list.$form.field('sort'), $wrap = $anchor.closest('.bt-sort-wrap'), current = $wrap.attr('data-value') || $sort.val() || 'rate';
        value = current == value ? value + '-asc' : value;
        $sort.val(value);
        Board.syncSort(list);
      }
      Board.change.call(list.$form[0]);
      return false;
    },
    readParams: function(list) {
      var $form = list.$form, params = {}, $filters = $form.field('filters'), full = $filters.data('valueFull') || {}, fields = {}, key, item;
      for (key in full) {
        item = full[key];
        if (!item || item.date_filter) continue;
        if (item.group && !(item.group == 's' && Aj.state.statusLimit > 1)) fields[item.field] = item.val;
        else { fields[item.field] = fields[item.field] || []; fields[item.field].push(item.val); }
      }
      for (key in fields) params[key] = fields[key].join ? fields[key].join(',') : fields[key];
      var query = $.trim($form.field('query').value()), type = $form.field('type').val(), sort = $form.field('sort').val();
      if (query) params.query = query; else delete params.query;
      if (type !== '' && type !== null && typeof type != 'undefined') params.type = type;
      if (sort !== '' && sort !== null && typeof sort != 'undefined') params.sort = sort;
      var from = $form.field('date_from').val(), to = $form.field('date_to').val();
      if (from) params.date_from = from;
      if (to) params.date_to = to;
      return params;
    },
    change: function() {
      var list = Board.listFor(this);
      if (!list || list.initializing) return;
      list.params = Board.readParams(list);
      Board.queue(list);
    },
    dateChange: function() {
      var form = this.form, $form = $(form), from = $form.field('date_from').val(), to = $form.field('date_to').val(), list = Board.listFor(form);
      if (!list || list.initializing || $(this).data('suppressDateChange')) return;
      if (from && to && from > to && list) {
        Board.setDate(list, 'date_from', to, true);
        Board.setDate(list, 'date_to', from, true);
        from = to; to = $form.field('date_to').val();
      }
      var controls = list.$form.field('filters').data('selectControls'), changed = false;
      if (controls) {
        changed = Board.syncDate(list, 'date_from', from, controls) || changed;
        changed = Board.syncDate(list, 'date_to', to, controls) || changed;
        controls.updateSelected();
      }
      if (!controls || changed) Board.change.call(form);
    },
    submit: function(e) { e.preventDefault(); Board.change.call(this); },
    openDate: function(list, type, controls) {
      var field = type == 'to' ? 'date_to' : 'date_from', $input = list.$form.field(field);
      controls.close();
      $input.trigger('focusval');
    },
    setDate: function(list, field, value, silent) {
      var $input = list.$form.field(field);
      if (silent) $input.data('suppressDateChange', true);
      $input.trigger('selectval', [value || '']);
      if (silent) $input.data('suppressDateChange', false);
    },
    syncDate: function(list, field, value, controls) {
      var item = Board.dateItem(list, field), val;
      if (!item) return false;
      val = (item.prefix || '') + item.val;
      if (value) {
        item.selected_name = Filters.formatDateFilterLabel(field, value);
        if (controls.hasSelected(val)) return false;
        controls.addSelected(item);
        return true;
      }
      if (controls.hasSelected(val)) {
        controls.delSelected(val);
        return true;
      }
      return false;
    },
    dateItem: function(list, field) {
      var type = field == 'date_to' ? 'to' : 'from', values = list.queryItems || [];
      for (var i = 0; i < values.length; i++) if (values[i].date_filter == type) return values[i];
      return false;
    },
    listFor: function(el) {
      var $column = $(el).closest('.bt-board-column'), id = $column.attr('data-board-id');
      for (var i = 0; i < Board.lists.length; i++) if (Board.lists[i].id == id) return Board.lists[i];
      return false;
    },
    queue: function(list) {
      clearTimeout(list.timer);
      list.generation++;
      if (list.xhr) list.xhr.abort();
      list.loading = false;
      list.pending = true;
      list.$more.prop('disabled', true);
      list.offset = 0;
      list.loadedDepth = 0;
      list.refreshDepth = 0;
      list.refreshScroll = null;
      list.refreshing = false;
      list.refreshHtml = '';
      list.failed = false;
      list.scrollTop = 0;
      list.restoreScroll = null;
      list.$results.scrollTop(0);
      list.$results.attr('aria-busy', 'true');
      Board.message(list, l('WEB_LOADING'));
      Board.save();
      list.timer = setTimeout(function() { Board.request(list, false); }, 1000);
    },
    request: function(list, more, refreshing) {
      clearTimeout(list.timer);
      list.pending = false;
      if (refreshing && !list.refreshing) {
        list.refreshing = true;
        list.refreshDepth = list.refreshDepth || list.loadedDepth || 0;
        list.refreshScroll = list.restoreScroll !== null && typeof list.restoreScroll != 'undefined' ? list.restoreScroll : (list.scrollTop || 0);
        list.refreshHtml = '';
      }
      if (!more) {
        list.generation++;
        if (list.xhr) list.xhr.abort();
        list.offset = 0;
        list.refreshHtml = '';
        if (!refreshing) { list.loadedDepth = 0; list.refreshing = false; list.refreshHtml = ''; }
        list.loading = false;
        if (!refreshing) {
          list.$more.detach();
          list.$more.prop('hidden', true).hide();
          list.$results.empty().append(list.$more);
        }
      }
      var generation = list.generation, params = copy(list.params);
      params.offset = more ? list.offset : 0;
      list.requestOffset = params.offset;
      if (refreshing) params.limit = Math.min(100, Math.max(20, list.refreshDepth - params.offset));
      list.loading = true;
      Board.message(list, l('WEB_LOADING'));
      list.$results.attr('aria-busy', 'true');
      list.$more.prop('disabled', true).addClass('loading');
      list.xhr = $.ajax(Aj.apiUrl, {
        type: 'POST', data: $.extend({}, params, {method: 'searchBoardIssues'}), dataType: 'json', xhrFields: {withCredentials: true},
        success: function(result) {
          if (generation != list.generation || !Board.active) return;
          list.xhr = null; list.loading = false; list.$more.prop('disabled', false).removeClass('loading');
          list.$results.attr('aria-busy', 'false');
          if (!result || result.error || result.ok === false) {
            list.failed = true;
            list.retryRefresh = !!refreshing;
            list.retryMore = !!list.requestOffset;
            list.retryDepth = list.refreshDepth;
            return Board.error(list, result && result.error || l('WEB_BOARD_NETWORK_ERROR'), true);
          }
          list.failed = false;
          Board.message(list, '');
          list.retryRefresh = false;
          var next = result.next_offset ? parseInt(result.next_offset, 10) || 0 : 0,
              total = parseInt(result.total_count, 10), pageDepth = next || list.requestOffset + (params.limit || 20);
          if (total >= 0) pageDepth = Math.min(pageDepth, total);
          list.offset = next;
          list.loadedDepth = pageDepth;
          if (refreshing) {
            list.refreshHtml += result.rows_html || '';
            if (next && next < list.refreshDepth) return Board.request(list, true, true);
            var targetScroll = list.refreshScroll || 0;
            list.$more.detach();
            list.$results.html(list.refreshHtml).append(list.$more);
            list.refreshing = false;
            list.refreshHtml = '';
            list.refreshDepth = 0;
            list.refreshScroll = null;
            list.restoreScroll = null;
            list.scrollTop = targetScroll;
            list.$more.prop('hidden', !next).toggle(!!next).attr('data-offset', next);
            list.restoring = true;
            list.$results.scrollTop(targetScroll);
            list.restoring = false;
          } else {
            if (result.rows_html) list.$more.before(result.rows_html);
            list.$more.prop('hidden', !next).toggle(!!next).attr('data-offset', next);
          }
          list.$column.toggleClass('with-trending', !!result.with_trending);
          if (!more) {
            Board.count(list, result.total_count, result.count_html);
          }
          Bugtracker.updateTime(list.$results);
          if (!refreshing) {
            list.$results.scrollTop(list.scrollTop || 0);
          }
          if (list.revealInitial) {
            list.revealInitial = false;
            BtMotion.reveal(list.$results[0]);
          }
          Board.save();
        },
        error: function(xhr, textStatus) {
          if (generation != list.generation || !Board.active) return;
          list.xhr = null; list.loading = false; list.$more.prop('disabled', false).removeClass('loading');
          list.$results.attr('aria-busy', 'false');
          if (xhr.status == 401) return location.href = '/auth';
          if (xhr.status == 0 && textStatus == 'abort') return;
          list.retryRefresh = !!refreshing;
          list.retryMore = !!list.requestOffset;
          list.retryDepth = list.refreshDepth;
          list.failed = true;
          Board.error(list, l('WEB_BOARD_NETWORK_ERROR'), true);
        }
      });
    },
    more: function(e) { e.preventDefault(); var list = Board.listFor(this); if (list && list.offset && !list.failed && !list.loading && !list.pending) Board.request(list, true); },
    retry: function(e) {
      e.preventDefault();
      var list = Board.listFor(this);
      if (!list || list.pending || list.loading) return;
      list.failed = false;
      if (list.retryRefresh) {
        list.refreshDepth = list.retryDepth || 0;
        Board.request(list, !!list.retryMore, true);
      } else {
        Board.request(list, !!list.requestOffset);
      }
    },
    error: function(list, message, retry) {
      list.$status.text(message);
      if (retry) $('<button type="button" class="bt-board-retry"></button>').text(l('WEB_BOARD_RETRY')).appendTo(list.$status.append(' '));
    },
    message: function(list, message) { list.$status.html(message || ''); },
    count: function(list, count, html) {
      list.countValue = count;
      var $count = $('.bt-board-count', list.$column);
      $count.attr('data-count', count);
      if (typeof html == 'string' && html) $count.html(html);
      else $count.html(l(count ? 'WEB_N_CARDS_HEADER' : 'WEB_CARDS_HEADER', {n: count}));
    },
    scroll: function() {
      var list = Board.listFor(this);
      if (!list || list.restoring) return;
      list.scrollTop = this.scrollTop;
      if (list.refreshing && list.$results.find('.bt-card-row').length) list.refreshScroll = list.scrollTop;
      Board.save();
      if (list.offset && !list.failed && !list.loading && !list.pending && this.scrollTop + this.clientHeight > this.scrollHeight - 240) Board.request(list, true);
    },
    closeColumn: function(e) {
      e.preventDefault();
      var list = Board.listFor(this), index, survivor, params;
      if (!list) return false;
      if (BtView.isPending()) return false;
      if (BtMotion.busy()) return false;
      index = Board.lists.indexOf(list);
      if (Board.lists.length <= 2) {
        survivor = Board.lists[index ? 0 : 1];
        params = Board.readParams(survivor);
        BtView.exitToList(params, function() {
          if (!Board.active || Board.lists.indexOf(list) < 0) return;
          survivor.params = params;
          Board.save([survivor]);
          Board.destroyList(list);
          Board.lists.splice(Board.lists.indexOf(list), 1);
        }, survivor.$column[0]);
        return false;
      }
      motion(function() {
        if (Aj.globalState.boardOrigin && Aj.globalState.boardOrigin.list === list) delete Aj.globalState.boardOrigin;
        Board.destroyList(list); list.$column.remove(); Board.lists.splice(index, 1);
        for (var i = 0; i < Board.lists.length; i++) Board.lists[i].$column.attr('data-board-index', i);
        Board.syncAddButton();
        Board.save();
      }, {type: 'close', columns: true});
      return false;
    },
    destroyList: function(list) {
      list.generation++;
      clearTimeout(list.timer);
      if (list.xhr) list.xhr.abort();
      list.$form.off('.board');
      list.$form.find('[data-name=filters]').destroySelect();
      list.$results.off('.board');
      Bugtracker.formDeinit(list.$form);
    },
    scheduleMutation: function() {
      clearTimeout(Board.mutationTimer);
      Board.mutationTimer = setTimeout(Board.refreshAll, 120);
    },
    refreshAll: function() {
      if (!Board.active) return;
      for (var i = 0; i < Board.lists.length; i++) {
        var list = Board.lists[i];
        if (!list.refreshing) {
          list.refreshDepth = list.loadedDepth || 0;
          list.refreshScroll = list.scrollTop || 0;
          list.restoreScroll = list.refreshScroll;
          list.refreshHtml = '';
          list.refreshing = true;
        }
        list.failed = false;
        list.generation++;
        if (list.xhr) list.xhr.abort();
        Board.request(list, false, true);
      }
    },
    save: function(only) {
      var columns = [], persisted = [], list, params, lists = only || Board.lists;
      for (var i = 0; i < lists.length; i++) {
        list = lists[i];
        params = list.initializing ? copy(list.params) : Board.readParams(list);
        columns.push({params: params, scrollTop: list.refreshing ? list.refreshScroll : (list.scrollTop || 0), loadedDepth: list.refreshing ? list.refreshDepth : (list.loadedDepth || 0)});
        persisted.push({params: params});
      }
      Aj.globalState.board = {owner: owner(), columns: columns};
      var settings = Board.preferences();
      if (Board.loading || !settings || !settings.enabled) return;
      var serialized = signature(persisted), pending = settings.request ? settings.request.signature : settings.saved;
      settings.queued = serialized == pending ? null : {columns: persisted, signature: serialized};
      clearTimeout(settings.timer);
      if (settings.queued) settings.timer = setTimeout(Board.flushSettings, 500);
    },
    flushSettings: function(callback) {
      var settings = Board.preferences();
      if (!settings) return callback && callback(true);
      if (Board.active) Board.save();
      clearTimeout(settings.timer);
      if (callback) settings.waiters.push(callback);
      if (settings.changing || settings.request) return;
      if (!settings.enabled || !settings.queued) return Board.settingsDone(settings, true);
      var payload = settings.request = settings.queued;
      settings.queued = null;
      function done(result) {
        if (settings !== Board.preferences()) return Board.settingsDone(settings, false);
        settings.request = null;
        if (!result.ok) {
          if (settings.enabled) settings.queued = settings.queued || payload;
          Board.settingsDone(settings, false);
          return showAlert(result.error || l('WEB_BOARD_SAVE_ERROR'));
        }
        settings.saved = payload.signature;
        Aj.state.boardPreferences.columns = payload.columns;
        Board.flushSettings();
      }
      $.ajax(Aj.apiUrl, {type: 'POST', data: {method: 'saveBoardColumns', columns: JSON.stringify(payload.columns)},
        dataType: 'json', xhrFields: {withCredentials: true}, timeout: 10000,
        success: done, error: function() { done({ok: false}); }});
    },
    originClick: function() {
      var list = Board.listFor(this), id = $(this).closest('.bt-card-row').attr('data-card-id');
      if (list && id) Aj.globalState.boardOrigin = {list: list, issueId: id};
    },
    getDialogParams: function(button) {
      var list = button && Board.listFor(button), origin = Aj.globalState.boardOrigin;
      return copy((list || origin && origin.list || Board.lists[0]).params);
    },
    getOriginParams: function() {
      var origin = Aj.globalState.boardOrigin;
      return (origin && origin.list || Board.lists[0]).params;
    },
    updateForm: function() {
      Board.refreshAll();
    },
    loadMore: function($loadMore) {
      var list = Board.listFor($loadMore);
      if (list && list.offset && !list.failed && !list.loading && !list.pending) Board.request(list, true);
    },
    updateIssuesCount: function(delta) {
      Board.scheduleMutation();
    },
    updateIssue: function(issueId, html) {
      if (typeof html != 'string' && html !== true && html !== false) return;
      if (typeof html == 'string') {
        Board.scheduleMutation();
        return;
      }
      for (var i = 0; i < Board.lists.length; i++) {
        var list = Board.lists[i], $cards = $('.bt-card-row[data-card-id="' + issueId + '"]', list.$results);
        $cards.each(function() {
          var wasHidden = $(this).hasClass('hide');
          $(this).toggleClass('hide', !html);
          if (wasHidden != !html) Board.count(list, Math.max(0, (parseInt(list.countValue, 10) || 0) + (html ? 1 : -1)));
        });
      }
      Board.scheduleMutation();
    },
    updateIssueStatus: function(issueId, status, statusHtml, fixed) {
      for (var i = 0; i < Board.lists.length; i++) $('.bt-card-row[data-card-id="' + issueId + '"]', Board.lists[i].$results).each(function() {
        $('.bt-card-status', this).html(statusHtml);
        $('.bt-card-thumb', this).toggleClass('fixed', !!fixed);
      });
      Board.scheduleMutation();
    },
    updateIssueCounters: function(issueId, countersHtml) {
      for (var i = 0; i < Board.lists.length; i++) $('.bt-card-row[data-card-id="' + issueId + '"] .bt-issue-counters', Board.lists[i].$results).attr('data-transient-replies', 0).html(countersHtml);
      if (window.Issue && Issue.applyTransientIssueCounters) Issue.applyTransientIssueCounters(issueId);
    },
    refreshIssue: function(issueId) {
      Board.scheduleMutation();
    }
  };

  window.Board = Board;
})(jQuery);
