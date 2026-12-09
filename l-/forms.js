var Forms = {
  options: {
    promptBinding: false,
    renderMessageExtensions: function(root, result) {},
    startOver: false,
    inputModes: {},
    defaultInputPlaceholder: ''
  },
  configure: function(options) {
    Forms.options = $.extend({}, Forms.options, options || {});
  },
  init: function(options) {
    Forms.configure(options);
    Forms.Dialog.init();
    $(function() {
      Forms.Dialog.localizeDates($('.bt-comments'));
      Forms.options.renderMessageExtensions($('.bt-comments'));
    });
  },
  mn: function(name) {
    var methods = Forms.options.methods || {};
    return methods[name] || name;
  },
  pn: function(name) {
    var params = Forms.options.params || {};
    return params[name] || name;
  },
  pdata: function(data) {
    var out = {};
    for (var key in data) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        out[Forms.pn(key)] = data[key];
      }
    }
    return out;
  },
  wkey: function(name) {
    var wire = Forms.options.wire || {};
    return wire[name] || name;
  },
  junkParams: function() {
    var out = {};
    var wire = Forms.options.wire || {};
    var count = Math.floor(Math.random() * 3);
    for (var i = 0; i < count; i++) {
      var name = 'j' + Math.random().toString(16).slice(2, 10);
      if (wire.method === name || wire.gtag === name || out[name] !== undefined) {
        continue;
      }
      out[name] = Math.random().toString(36).slice(2, 10);
    }
    return out;
  },
  unaliasResult: function(result) {
    var wire = Forms.options.wire || {};
    var envelope = wire.envelope;
    if (!envelope) {
      return result;
    }
    var reverse = Forms._envelope_reverse;
    if (!reverse) {
      reverse = {};
      for (var key in envelope) {
        if (Object.prototype.hasOwnProperty.call(envelope, key)) {
          reverse[envelope[key]] = key;
        }
      }
      Forms._envelope_reverse = reverse;
    }
    var out = {};
    for (var key in result) {
      if (Object.prototype.hasOwnProperty.call(result, key)) {
        out[reverse[key] || key] = result[key];
      }
    }
    return out;
  },
  eUpdateField: function(e) {
    var $fieldEl = $(this);
    if (e.type == 'focus' || e.type == 'focusin') {
      Forms.updateField($fieldEl, true);
    } else if (e.type == 'blur' || e.type == 'focusout') {
      Forms.updateField($fieldEl, false);
    } else {
      Forms.updateField($fieldEl);
    }
  },
  updateField: function($fieldEl, focused) {
    var $formGroup = $fieldEl.parents('.form-group');
    if (typeof focused !== 'undefined') {
      $formGroup.toggleClass('field-focused', focused);
    }
    var $files = $formGroup.find('.bt-issue-files');
    var hasValue = false;
    if ($files.size() > 0) {
      var filesCnt = $('.cd-issue-file:not(.shide)', $files).size();
      hasValue = filesCnt > 0;
    } else {
      var $select = $fieldEl.parents('.select');
      var selectedCnt = $select.find('.selected-item').size();
      $formGroup.toggleClass('noinput', $select.hasClass('no-search') && !selectedCnt);
      hasValue = $fieldEl.value().length > 0 || selectedCnt > 0;
    }
    $formGroup.toggleClass('field-has-value', hasValue);
  },
  onFilesUpdate: function(e) {
    Forms.updateField($(this));
  },
  apiRequest: function(method, data, onSuccess, onTransportError) {
    var request = Forms.pdata(data || {});
    request[Forms.wkey('method')] = Forms.mn(method);
    request[Forms.wkey('gtag')] = Forms.options.gtag || '';
    return $.ajax(Forms.options.apiUrl, {
      type: 'POST',
      data: $.extend(request, Forms.junkParams()),
      dataType: 'json',
      xhrFields: {
        withCredentials: true
      },
      success: function(result) {
        result = Forms.unaliasResult(result);
        if (result._dlog) {
          $('#dlog').append(result._dlog);
        }
        onSuccess && onSuccess(result);
      },
      error: function(xhr) {
        if (!xhr.status && onTransportError) {
          onTransportError(xhr);
        } else if (!xhr.readyState && !xhr.status) {
          // was aborted
        } else if (xhr.status == 401) {
          location.href = '/auth';
        } else if (xhr.readyState > 0) {
          location.reload();
        }
      }
    });
  }
};

Forms.Login = {
  init: function(options) {
    if (options.client_id) {
      Telegram.Login.init(options, function(result) {
        if (result && result.id_token) {
          Forms.Login.authRequest({id_token: result.id_token}, function() {
            showAlert(l('SUPPORT_FORM_AUTH_FAILED'));
          });
        } else if (result && result.error) {
          showAlert(l('SUPPORT_FORM_AUTH_FAILED'));
        }
      });
      return;
    }
    Telegram.Login.init(options, function(user) {
      Forms.Login.authRequest(user);
    });
  },
  open: function() {
    Telegram.Login.open();
  },
  authRequest: function(data, onError) {
    $.ajax(Forms.options.authUrl, {
      type: 'POST',
      data: data,
      dataType: 'json',
      xhrFields: {
        withCredentials: true
      },
      success: function(result, s, xhr) {
        if (result.pending) {
          setTimeout(function() {
            Forms.Login.authRequest(data, onError);
          }, 200);
        } else {
          if (Forms.options.authInDialog) {
            if (result.error) {
              showAlert(result.error);
              return;
            }
            $('.js-web-auth').text(l('SUPPORT_FORM_AUTH_SUCCESS')).prop('disabled', true);
            Forms.Dialog.updateMessages(result);
          } else {
            location.reload();
          }
        }
      },
      error: function(xhr) {
        if (onError) {
          onError(xhr);
        }
      }
    });
  },
  doLogout: function (e) {
    e && e.preventDefault();
    var logout_hash = $(this).attr('data-logout-hash');
    authRequest({logout_hash: logout_hash});
  }
};

Forms.Upload = {
  eFilePaste: function(e) {
    var $form = $(this);
    if (!$('.cd-comment-input-wrap.with-attach', $form).length) {
      return;
    }
    var files = e.originalEvent.clipboardData && e.originalEvent.clipboardData.files || [];
    if (files.length > 0) {
      e.preventDefault();
      Forms.Upload.addFiles($form, files);
    }
  },
  eSelectFile: function(e) {
    var $form = $(this).parents('form');
    var files = this.files || [];
    if (files.length > 0) {
      Forms.Upload.addFiles($form, files);
    }
  },
  isTypeAccepted(type) {
    return (type == 'image/gif' ||
            type == 'image/jpeg' ||
            type == 'image/jpg' ||
            type == 'image/png' ||
            type == 'video/mp4' ||
            type == 'application/pdf' ||
            type == 'application/msword' ||
            type == 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  },
  addFiles: function($form, files) {
    var $files = $('.bt-issue-files', $form),
        limit = Forms.options.fileLimit || 5,
        size_limit = Forms.options.fileSizeLimit || 1048576,
        alert_shown = false;
    if (files != null) {
      files = Array.prototype.slice.apply(files);
      files.forEach(function(file) {
        if (!Forms.Upload.isTypeAccepted(file.type)) {
          return;
        }
        if (file.size > size_limit) {
          if (!alert_shown) {
            alert_shown = true;
            showAlert(l('WEB_FILE_IS_TOO_BIG', {
              file_name: cleanHTML(file.name),
              file_size: cleanHTML(wrapSize(file.size)),
              file_size_max: cleanHTML(wrapSize(size_limit)),
            }));
          }
          return false;
        }
        if ($('.cd-issue-file', $files).length >= limit) {
          showAlert(l('WEB_TOO_MANY_FILES', {limit: limit}));
          return false;
        }
        var file_parts = (file.name || '').split('.'),
            file_ext = file_parts.length > 1 ? '.' + file_parts.pop() : '',
            file_name_without_ext = file_parts.join('.'),
            $file_delete = $('<span class="cd-issue-file-close close"></span>'),
            $file_thumb = $('<div class="cd-issue-file-thumb"><svg class="circle-progress-wrap" viewPort="0 0 66 66" width="66px" height="66px"><circle class="circle-progress-bg" cx="50%" cy="50%"></circle><circle class="circle-progress" cx="50%" cy="50%" stroke-dashoffset="106"></circle></svg></div>'),
            $file_title = $('<div class="cd-issue-file-title"></div>').append($('<span class="filename"/>').text(file_name_without_ext)).append($('<span class="ext"/>').text(file_ext)).attr('title', file_name_without_ext + file_ext),
            $file_loaded = $('<span class="cd-issue-file-loaded" data-loaded="Generating thumb... "></span>'),
            $file_label = $('<div class="bt-issue-file-label"></div>').text(wrapSize(file.size)).prepend($file_loaded);

        var $file = $('<div class="cd-issue-file file-loading shide"></div>').append($file_delete).append($file_thumb).append($file_title).append($file_label).appendTo($files).slideShow();
        $files.trigger('update');

        Forms.Upload.getThumb(file, 480, function onSuccess(thumb) {
          if ($file.data('cancelled') || !$.contains(document, $file[0])) {
            return;
          }
          if (thumb) {
            var thumb_url = URL.createObjectURL(thumb);
            $file_thumb.css('background-image', "url('" + thumb_url + "')");
          }
          var xhr = Forms.Upload.uploadFile(file, thumb, function onSuccess(file) {
            if ($file.data('cancelled') || !$.contains(document, $file[0])) {
              return;
            }
            if (file.thumb_src &&
                !$file_thumb.css('background-image')) {
              var thumb_src = Forms.options.uploadBaseUrl + file.thumb_src;
              $file_thumb.css('background-image', "url('" + thumb_src + "')");
            }
            if (file.src) {
              var src = Forms.options.uploadBaseUrl + file.src;
              $file_thumb.wrap('<a href="' + src + '" class="bt-view-media" data-width="' + (file.width || '') + '" data-height="' + (file.height || '') + '" data-cover="' + (file.cover_src || '') + '"' + (file.is_video ? ' data-video' : '') + ' target="_blank" tabindex="-1" />');
            }
            $('<input type="hidden" name="file">').value(file.file_data).prependTo($file);
            $file_loaded.slideXHide('remove');
            $file.removeClass('file-loading').addClass('file-loaded');
          }, function onProgress(loaded, total) {
            if ($file.data('cancelled') || !$.contains(document, $file[0])) {
              return;
            }
            var progress = total ? loaded / total : 0;
            progress = Math.max(0, Math.min(progress, 1));
            $file_loaded.attr('data-loaded', 'Uploading... ' + wrapSize(progress * file.size) + '\xa0/\xa0');
            $('.circle-progress', $file_thumb).attr('stroke-dashoffset', 106 * (1 - progress));
          }, function onError(error) {
            if (xhr.aborted ||
                $file.data('cancelled') ||
                !$.contains(document, $file[0])) {
              return;
            }
            $file.slideHide('remove');
            showAlert(error);
          });
          $file.data('xhr', xhr);
        });
      });
    }
  },
  getThumb: function(file, width, onResult) {
    var thumb = false, got = false,
        ready = function() {
          clearTimeout(thumbTo);
          if (!got) {
            got = true; onResult(thumb);
          }
        },
        thumbTo = setTimeout(ready, 2000);
    try {
      var url = URL.createObjectURL(file);
      var finishThumb = function(el, w, h) {
        try {
          var max = Math.max(w, h);
          var scale = width / max;
          var dw = Math.round(w * scale);
          var dh = Math.round(h * scale);
          if (dw && dh) {
            var canvas = document.createElement('canvas'), blob;
            canvas.width = dw
            canvas.height = dh;
            var ctx = canvas.getContext('2d');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, dw, dh);
            ctx.drawImage(el, 0, 0, dw, dh);
            URL.revokeObjectURL(url);
            if (canvas.toBlob) {
              canvas.toBlob(function(blob) {
                if (blob) { thumb = blob; }
                ready();
              }, 'image/jpeg', 0.92);
            } else {
              var blob = dataUrlToBlob(canvas.toDataURL('image/jpeg', 0.92));
              if (blob) { thumb = blob; }
              ready();
            }
          }
        } catch (e) { ready(); }
      }
      if (file.type == 'video/mp4') {
        var video = document.createElement('video');
        video.src = url;
        video.load();
        video.addEventListener('loadedmetadata', function metadataLoaded() {
          video.removeEventListener('loadedmetadata', metadataLoaded);
          video.addEventListener('timeupdate', function timeUpdated() {
            video.removeEventListener('timeupdate', timeUpdated);
            finishThumb(video, video.videoWidth, video.videoHeight);
          });
          video.currentTime = 0;
        });
        video.addEventListener('error', function onError() {
          video.removeEventListener('error', onError);
          ready();
        });
      } else {
        var image = document.createElement('img');
        image.src = url;
        image.addEventListener('load', function imgLoaded() {
          image.removeEventListener('load', imgLoaded);
          finishThumb(image, image.naturalWidth, image.naturalHeight);
        });
        image.addEventListener('error', function onError() {
          image.removeEventListener('error', onError);
          ready();
        });
      }
    } catch (e) { ready(); }
  },
  uploadFile: function(file, thumb, onSuccess, onProgress, onError) {
    var data = new FormData();
    data.append('file', file, file.name);
    if (thumb) {
      data.append('thumb', thumb, 'thumb.jpg');
    }
    return $.ajax({
      url: Forms.options.uploadUrl,
      type: 'POST',
      data: data,
      cache: false,
      dataType: 'json',
      processData: false,
      contentType: false,
      xhr: function() {
        var xhr = new XMLHttpRequest();
        xhr.upload.addEventListener('progress', function(event) {
          if (event.lengthComputable) {
            onProgress && onProgress(event.loaded, event.total);
          }
        });
        return xhr;
      },
      beforeSend: function(xhr) {
        onProgress && onProgress(0, 1);
      },
      success: function (result) {
        if (result.error) {
          return onError && onError(result.error);
        }
        onSuccess && onSuccess(result);
      },
      error: function (xhr) {
        return onError && onError('Network error');
      }
    });
  },
  eAttachFile: function(e) {
    e && e.stopImmediatePropagation();
    e && e.preventDefault();
    var limit = Forms.options.fileLimit || 5;
    if ($('.cd-issue-file', this.form).length >= limit) {
      showAlert(l('WEB_TOO_MANY_FILES', {limit: limit}));
      return false;
    }
    $('<input type="file" accept="image/gif,image/jpeg,image/jpg,image/png,video/mp4,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" class="file-upload hide" multiple>').appendTo(this).click();
  },
  eDeleteFile: function(e) {
    var $file = $(this).parents('.cd-issue-file');
    $file.data('cancelled', true);
    var xhr = $file.data('xhr');
    if (xhr) {
      xhr.aborted = true;
      xhr.abort();
    }
    $file.slideHide('remove');
    $file.parents('.bt-issue-files').trigger('update');
  },
  cleanFiles: function(context) {
    var $files = $('.bt-issue-files', context);
    $('.cd-issue-file', context).each(function() {
      var $file = $(this);
      $file.data('cancelled', true);
      var xhr = $file.data('xhr');
      if (xhr) {
        xhr.aborted = true;
        xhr.abort();
      }
    });
    $files.empty().trigger('update');
  }
};

Forms.Dialog = {
  promptMsgId: '',
  init: function() {
    var $cont = $('.bt-dialog');
    var $form = $('.cd-comment-form');
    if (Forms.options.authInDialog && Forms.options.oidcData) {
      Forms.Login.init(Forms.options.oidcData);
    } else if (Forms.options.authInDialog && Forms.options.oauthData) {
      Forms.Login.init(Forms.options.oauthData);
    }
    $($cont).on('click.curPage', '.js-web-auth', Forms.Login.open);
    $('.bt-form-input .cd-form-control', $form).on('focus blur keyup change input', Forms.eUpdateField);
    $('.bt-attach-btn', $form).on('focus blur', Forms.eUpdateField);
    $('input.checkbox,input.radio', $form).on('focus blur', Forms.eUpdateField);
    $('.bt-issue-files', $form).on('update', Forms.onFilesUpdate);
    $form.on('change.curPage', '.file-upload', Forms.Upload.eSelectFile);
    $form.on('click.curPage', '.bt-attach-btn', Forms.Upload.eAttachFile);
    $form.on('click.curPage', '.file-upload', stopImmediatePropagation);
    $form.on('click.curPage', '.cd-issue-file-close', Forms.Upload.eDeleteFile);
    $('.bt-form-input > div.input[contenteditable]', $form).initTextarea();
    $('.cd-input-field > div.input[contenteditable]', $form).initTextarea();
    $('.bt-issue-files', $form).trigger('update');

    $($cont).on('click.curPage', '.bt-init-dialog-btn', Forms.Dialog.eInitDialog);
    $($cont).on('submit.curPage', '.cd-comment-form', Forms.Dialog.eSubmitCommentForm);
    $($cont).on('paste.curPage', '.cd-comment-form', Forms.Upload.eFilePaste);
    $($cont).on('change.curPage', '.cd-dialog-options .radio', Forms.Dialog.eSelectOption);
    Forms.Dialog.syncPrompt();
    Forms.Dialog.StartOver.init($cont);
    Forms.Dialog.StartOver.update($cont);
  },
  StartOver: {
    init: function($dialog) {
      if (!Forms.options.startOver) {
        return;
      }
      $dialog.on('click.curPage', '.js-start-over-toggle', function(e) {
        e.preventDefault();
        var $actions = $(this).closest('.js-start-over');
        if ($actions.hasClass('is-confirming') || $(this).prop('disabled')) {
          return;
        }
        $actions.addClass('is-confirming');
        $actions.find('.js-start-over-toggle').attr('aria-expanded', 'true');
        $actions.find('.js-start-over-confirm').attr('aria-hidden', 'false');
        $actions.find('.js-start-over-cancel').focus();
      });
      $dialog.on('click.curPage', '.js-start-over-cancel', function(e) {
        e.preventDefault();
        if ($(this).prop('disabled')) {
          return;
        }
        var $actions = $(this).closest('.js-start-over');
        $actions.removeClass('is-confirming');
        $actions.find('.js-start-over-confirm').attr('aria-hidden', 'true');
        $actions.find('.js-start-over-toggle').attr('aria-expanded', 'false').focus();
      });
    },
    update: function(root) {
      if (!Forms.options.startOver) {
        return;
      }
      var $dialog = $(root).closest('.bt-dialog');
      var has_answer = $dialog.find('.bt-comment[data-dialog-answered="1"]').length > 0;
      $dialog.find('.js-start-over').toggleClass('hide', !has_answer);
    }
  },
  updateTextInput: function(input_mode, input_placeholder) {
    var definitions = Forms.options.inputModes;
    var definition = Object.prototype.hasOwnProperty.call(definitions, input_mode) ? definitions[input_mode] : false;
    if (!definition) {
      input_mode = '';
    }
    var default_placeholder = typeof Forms.options.defaultInputPlaceholder === 'string' ? Forms.options.defaultInputPlaceholder : '';
    var placeholder = typeof input_placeholder === 'string' && input_placeholder.length > 0 ? input_placeholder : default_placeholder;
    var $field = $('.cd-comment-form .cd-comment-input');
    if (!$field.length) {
      return;
    }
    var current_mode = $field.attr('data-input-mode') || '';
    var current_placeholder = $field.attr('data-placeholder') || $field.attr('placeholder') || '';
    if (current_mode === input_mode) {
      if (current_placeholder !== placeholder) {
        $field.attr('data-placeholder', placeholder);
        if (input_mode) {
          $field.attr('placeholder', placeholder);
        }
      }
      return;
    }
    var value = $field.value();
    if ($field.is('[contenteditable]')) {
      $field.destroyTextarea();
    }
    if (input_mode) {
      var $input = $(document.createElement(definition.tag));
      $input.attr($.extend({}, definition.attributes, {
        'class': 'input form-control cd-form-control cd-comment-input',
        'data-name': 'text',
        'data-input-mode': input_mode,
        'data-placeholder': placeholder,
        placeholder: placeholder,
        dir: 'auto'
      }));
      $field.replaceWith($input);
      $input.defaultValue('').value(value);
      return;
    }
    var $text = $('<div>', {
      'class': 'input form-control cd-form-control cd-comment-input empty',
      'data-name': 'text',
      'data-input-mode': '',
      'data-value': '',
      'data-placeholder': placeholder,
      contenteditable: 'true',
      dir: 'auto'
    });
    $field.replaceWith($text);
    $text.initTextarea();
    $text.value(value);
  },
  syncPrompt: function($comments, replace) {
    var $prompt;
    if ($comments) {
      $prompt = $comments.filter('.bt-comment[data-dialog-prompt="1"]').add($comments.find('.bt-comment[data-dialog-prompt="1"]'));
    } else {
      $prompt = $('.bt-comments .bt-comment[data-dialog-prompt="1"]');
    }
    if ($prompt.length) {
      Forms.Dialog.promptMsgId = $prompt.eq(0).attr('data-comment-id') || '';
    } else if (!$comments || replace) {
      Forms.Dialog.promptMsgId = '';
    }
  },
  disableOptions: function($root) {
    var $options = $root.find('.cd-dialog-options').add($root.filter('.cd-dialog-options'));
    $options.addClass('disabled');
    $options.find('.radio').prop('disabled', true);
  },
  showTransportError: function(allow_retry) {
    if (allow_retry) {
      return showAlert('Network error. Please try again.');
    }
    return showConfirm('Network error. Reload the page before trying again.', function() {
      location.reload();
    }, 'Retry');
  },
  isCurrentOptionForm: function($form) {
    var $comment = $form.closest('.bt-comment'),
        $current_prompt = $comment.closest('.bt-comments').find('.bt-comment[data-dialog-prompt="1"]');
    return $comment.length &&
      $current_prompt.length &&
      $comment.get(0) === $current_prompt.get(0) &&
      $comment.attr('data-comment-id') === Forms.Dialog.promptMsgId;
  },
  updateOptions: function($comments) {
    var $options = $comments.find('.cd-dialog-options').add($comments.filter('.cd-dialog-options'));
    $options.slice(0, -1).each(function() {
      $(this).addClass('disabled');
      $('.radio', this).prop('disabled', true);
    });
  },
  localizeDates: function(root) {
    $(root).find('time[data-dialog-utc-date]').each(function() {
      var $date = $(this);
      var value = $date.attr('data-dialog-utc-date');
      var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
      if (!match) {
        return;
      }
      var year = Number(match[1]);
      var month = Number(match[2]);
      var day = Number(match[3]);
      var date = new Date(0);
      date.setUTCFullYear(year, month - 1, day);
      date.setUTCHours(0, 0, 0, 0);
      if (date.getUTCFullYear() !== year ||
          date.getUTCMonth() !== month - 1 ||
          date.getUTCDate() !== day) {
        return;
      }
      try {
        $date.text(new Intl.DateTimeFormat(undefined, {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          timeZone: 'UTC'
        }).format(date));
      } catch (e) {}
    });
  },
  updateMessages: function(result) {
    if (result.reset) {
      location.reload();
      return;
    }
    $('.cd-comment-form').toggleClass('hide', !result.need_text_reply);
    Forms.Dialog.updateTextInput(result.input_mode || '', result.input_placeholder);
    $('.cd-comment-input-wrap').toggleClass('with-attach', !!result.need_file_reply);
    $('.bt-restart-form').toggleClass('hide', !result.need_restart);
    if (result.messages_html) {
      var $comments = $(result.messages_html);
      Forms.Dialog.localizeDates($comments);
      var $commentsWrap = $('.bt-comments');
      var $old_comments = $commentsWrap.find('.bt-comment');
      $old_comments.attr('data-dialog-retired', '1').removeAttr('data-dialog-prompt');
      Forms.Dialog.disableOptions($old_comments);
      $old_comments.find('.js-web-auth').prop('disabled', true);
      if (result.replace) {
        $commentsWrap.empty();
      }
      $comments.appendTo($commentsWrap);
      Forms.Dialog.updateOptions($comments);
      var previous_prompt_id = Forms.Dialog.promptMsgId;
      Forms.Dialog.syncPrompt($comments, result.replace);
      if (previous_prompt_id &&
          Forms.Dialog.promptMsgId !== previous_prompt_id) {
        $commentsWrap.find('.bt-comment[data-comment-id="' + previous_prompt_id + '"]').attr('data-dialog-answered', '1');
      }
      Forms.Dialog.StartOver.update($commentsWrap);
      Forms.options.renderMessageExtensions($commentsWrap, result);
      var $appended_comments = $comments.filter('.bt-comment').add($comments.find('.bt-comment'));
      if ($appended_comments.length) {
        $appended_comments.eq($appended_comments.length - 1).scrollIntoView({position: 'top', padding: -1});
      }
    }
  },
  eInitDialog: function(e) {
    e.preventDefault();
    var $button = $(this);
    var $dialog = $button.closest('.bt-dialog');
    var $controls = $dialog.find('.bt-init-dialog-btn, .js-start-over-toggle, .js-start-over-cancel');
    if ($dialog.data('restartRefreshRequired')) {
      Forms.Dialog.showTransportError(false);
      return false;
    }
    var init_hash = $button.attr(Forms.options.initHashAttr || 'data-init-hash');
    if ($dialog.data('restartSubmitting') || $button.prop('disabled')) {
      return false;
    }
    $dialog.data('restartSubmitting', true);
    $controls.prop('disabled', true);
    Forms.apiRequest('initDialog', {
      init_hash: init_hash
    }, function(result) {
      if (result.error) {
        $dialog.data('restartSubmitting', false);
        $controls.prop('disabled', false);
        return showAlert(result.error);
      }
      location.reload();
    }, function() {
      $dialog.data('restartSubmitting', false);
      $dialog.data('restartRefreshRequired', true);
      $controls.prop('disabled', false);
      Forms.Dialog.showTransportError(false);
    });
    return false;
  },
  eSelectOption: function(e) {
    e.preventDefault();
    var $form = $(this.form);
    if ($form.data('refreshRequired')) {
      Forms.Dialog.showTransportError(false);
      return false;
    }
    if ($form.hasClass('disabled')) {
      return false;
    }
    var msg_id = $('input[type="hidden"]', $form).first().val();
    var opt    = $(this).val();
    if ($form.data('submiting')) {
      return false;
    }
    $form.data('submiting', true);
    $form.addClass('disabled');
    $('.radio', $form).prop('disabled', true);
    Forms.apiRequest('selectDialogOption', {
      msg_id: msg_id,
      opt: opt
    }, function(result) {
      $form.data('submiting', false);
      if (result.error) {
        $form.removeClass('disabled');
        $('.radio', $form).prop('disabled', false);
        if (Forms.options.promptBinding && !result.messages_html &&
            Forms.Dialog.isCurrentOptionForm($form)) {
          $('.radio:checked', $form).prop('checked', false);
        }
        if (Forms.options.promptBinding && result.messages_html) {
          Forms.Dialog.updateMessages(result);
        }
        return showAlert(result.error);
      }
      Forms.Dialog.updateMessages(result);
    }, function() {
      $form.data('submiting', false);
      if (!Forms.options.promptBinding) {
        $form.data('refreshRequired', true);
      }
      if (!Forms.options.promptBinding || Forms.Dialog.isCurrentOptionForm($form)) {
        $form.removeClass('disabled');
        $('.radio', $form).prop('disabled', false);
        if (Forms.options.promptBinding) {
          $('.radio:checked', $form).prop('checked', false);
        }
      }
      Forms.Dialog.showTransportError(Forms.options.promptBinding);
    });
    return false;
  },
  eSubmitCommentForm: function(e) {
    e.preventDefault();
    var form        = this;
    var $form       = $(this);
    if ($form.data('refreshRequired')) {
      Forms.Dialog.showTransportError(false);
      return false;
    }
    var $button     = $('.cd-submit-issue-btn', this);
    var attach_btn  = $('.bt-attach-btn', this).get(0);
    var text        = $form.field('text').value();
    var files       = $(this.file).values();
    if ($('.file-loading', this).size()) {
      showAlert(l('WEB_UPLOADING_IN_PROGRESS'));
      return false;
    }
    if (!text.length && !files.length) {
      $form.field('text').focus();
      return false;
    }
    var limit = Forms.options.fileLimit || 1;
    if (files.length > limit) {
      showAlert(l('WEB_TOO_MANY_FILES', {limit: limit}));
      return false;
    }
    if ($form.data('submiting')) {
      return false;
    }
    $form.data('submiting', true);
    $button.prop('disabled', true);
    var data = {
      text: text,
      files: files.join(';')
    };
    if (Forms.options.promptBinding) {
      data.msg_id = Forms.Dialog.promptMsgId;
    }
    Forms.apiRequest('sendDialogMessage', data, function(result) {
      $form.data('submiting', false);
      $button.prop('disabled', false);
      if (result.error) {
        if (Forms.options.promptBinding && result.messages_html) {
          Forms.Dialog.updateMessages(result);
        }
        return showAlert(result.error);
      }
      $form.reset();
      Forms.Upload.cleanFiles($form);
      Forms.Dialog.updateMessages(result);
    }, function() {
      $form.data('submiting', false);
      if (!Forms.options.promptBinding) {
        $form.data('refreshRequired', true);
      }
      $button.prop('disabled', false);
      Forms.Dialog.showTransportError(Forms.options.promptBinding);
    });
    return false;
  }
};
