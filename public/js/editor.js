/*
 * 可视化正文编辑器（旧站 aci_mdeditor + xn_tinymce + till_shortcode_pack 的功能整合升级）。
 *
 * 工作方式：
 * - 页面里每个 <textarea data-editor="1" name="message"> 被包成「工具栏 + contenteditable 编辑区」；
 * - 原 textarea 保留在表单里（隐藏），提交前由脚本同步 contenteditable 的 HTML 回 textarea；
 * - 工具栏按钮操作的是当前选区（加粗/颜色/对齐/列表/引用/代码块/表格/图片/链接/短代码卡片）；
 * - 图片可粘贴图床地址，也可用「上传」按钮走 /upload（后台已有上传组件，见 admin 路由）。
 *
 * 渐进增强：脚本禁用或加载失败时，原 textarea 照常可提交，不依赖任何外部 CDN。
 * 样式见 public/css/editor.css。
 */
(function () {
  'use strict';

  var COLOR_OPTIONS = [
    ['黑色', '#222222'], ['浅灰', '#6c757d'], ['红色', '#dc3545'], ['橙色', '#fd7e14'],
    ['绿色', '#28a745'], ['蓝色', '#007bff'], ['紫色', '#6f42c1']
  ];
  var SIZE_OPTIONS = [12, 14, 16, 18, 20, 24, 36];
  var ALERT_OPTIONS = [
    ['主题蓝', 'primary'], ['灰色', 'secondary'], ['青色', 'info'],
    ['绿色', 'success'], ['红色', 'danger'], ['橙色', 'warning']
  ];
  var SWAG_OPTIONS = [
    ['迷幻紫', 'purple'], ['西瓜红', 'red'], ['天空之境', 'dreamy'], ['小宇宙', 'cosmos'],
    ['橄榄绿', 'olive'], ['小太阳', 'sun'], ['优雅紫', 'lavender'], ['深邃黑', 'deepdark']
  ];

  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function fragmentOf(html) {
    var tpl = document.createElement('template');
    tpl.innerHTML = html;
    return tpl.content;
  }

  /** 当前选区是否在 editor 内 */
  function selectionIn(editor) {
    var sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    var range = sel.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return null;
    return { sel: sel, range: range };
  }

  /** 在选区插入节点；选区不在 editor 内时追加到末尾 */
  function insertNode(editor, node) {
    editor.focus();
    var ctx = selectionIn(editor);
    if (!ctx) {
      editor.appendChild(node);
      return;
    }
    ctx.range.deleteContents();
    ctx.range.insertNode(node);
    var after = document.createRange();
    after.setStartAfter(node);
    after.setEndAfter(node);
    ctx.sel.removeAllRanges();
    ctx.sel.addRange(after);
  }

  function insertHtml(editor, html) {
    insertNode(editor, fragmentOf(html));
  }

  /** 给当前选区套一层元素（无选区时插入占位内容） */
  function wrapSelection(editor, tag, attrs, placeholder) {
    editor.focus();
    var ctx = selectionIn(editor);
    if (!ctx) {
      var node = document.createElement(tag);
      if (attrs) Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
      node.textContent = placeholder || '文本';
      editor.appendChild(node);
      return;
    }
    if (ctx.range.collapsed) {
      var empty = document.createElement(tag);
      if (attrs) Object.keys(attrs).forEach(function (k) { empty.setAttribute(k, attrs[k]); });
      empty.textContent = placeholder || '文本';
      ctx.range.insertNode(empty);
      var r = document.createRange();
      r.selectNodeContents(empty);
      ctx.sel.removeAllRanges();
      ctx.sel.addRange(r);
      return;
    }
    var wrapper = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { wrapper.setAttribute(k, attrs[k]); });
    try {
      wrapper.appendChild(ctx.range.extractContents());
      ctx.range.insertNode(wrapper);
    } catch (e) {
      var text = escapeHtml(ctx.sel.toString());
      ctx.range.deleteContents();
      ctx.range.insertNode(fragmentOf('<' + tag + '>' + text + '</' + tag + '>'));
      return;
    }
    var r2 = document.createRange();
    r2.selectNodeContents(wrapper);
    ctx.sel.removeAllRanges();
    ctx.sel.addRange(r2);
  }

  /** 当前选区所在块级元素（对齐/标题用） */
  function currentBlock(editor) {
    var ctx = selectionIn(editor);
    if (!ctx) return null;
    var node = ctx.range.startContainer;
    while (node && node !== editor) {
      if (node.nodeType === 1 && /^(P|DIV|LI|H1|H2|H3|H4|H5|H6|BLOCKQUOTE|PRE|TD|TH)$/.test(node.tagName)) return node;
      node = node.parentNode;
    }
    return null;
  }

  // ---------- 动作 ----------

  function actionColor(editor, color) { wrapSelection(editor, 'span', { style: 'color:' + color }); }
  function actionSize(editor, size) { wrapSelection(editor, 'span', { style: 'font-size:' + size + 'px' }); }

  function actionAlign(editor, align) {
    editor.focus();
    var block = currentBlock(editor);
    if (block) block.style.textAlign = align;
    else document.execCommand('justify' + align[0].toUpperCase() + align.slice(1), false, null);
  }

  function actionHeading(editor, level) {
    editor.focus();
    var tag = level === 'P' ? '<p>' : '<' + level + '>';
    document.execCommand('formatBlock', false, tag);
  }

  function actionLink(editor) {
    var ctx = selectionIn(editor);
    var selected = ctx ? ctx.sel.toString() : '';
    var href = window.prompt('链接地址（https:// 开头）：', 'https://');
    if (!href) return;
    if (!/^(https?:|mailto:|\/)/i.test(href)) href = 'https://' + href;
    if (selected !== '') {
      wrapSelection(editor, 'a', { href: href });
    } else {
      var a = document.createElement('a');
      a.setAttribute('href', href);
      a.textContent = href;
      insertNode(editor, a);
    }
  }

  /** 在光标处插入 <img> */
  function insertImage(editor, src) {
    var img = document.createElement('img');
    img.setAttribute('src', src);
    img.setAttribute('alt', '');
    insertNode(editor, img);
  }

  function actionImage(editor) {
    var src = window.prompt('图片地址（https:// 或站内 /upload/...）：', 'https://');
    if (!src) return;
    insertImage(editor, src);
  }

  /** 从表单里取 CSRF token（发帖页 hidden input name="_csrf"） */
  function csrfTokenOf(editor) {
    var form = editor.closest('form');
    if (!form) return '';
    var input = form.querySelector('input[name="_csrf"]');
    return input ? input.value : '';
  }

  /**
   * 上传图片：选文件 → POST /upload/image（multipart，带 _csrf）→ 插入返回的 URL。
   * 上限 2MB、仅 png/jpg/gif/webp（服务端按文件头校验）。
   */
  function actionUploadImage(editor, button) {
    var picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/png,image/jpeg,image/gif,image/webp';
    picker.style.display = 'none';
    picker.addEventListener('change', function () {
      var file = picker.files && picker.files[0];
      if (!file) { picker.remove(); return; }
      if (file.size > 2 * 1024 * 1024) {
        window.alert('图片不能超过 2MB');
        picker.remove();
        return;
      }
      var original = button.innerHTML;
      button.disabled = true;
      button.innerHTML = '上传中…';
      var body = new FormData();
      body.append('file', file);
      body.append('_csrf', csrfTokenOf(editor));
      fetch('/upload/image', { method: 'POST', body: body, credentials: 'same-origin' })
        .then(function (res) { return res.json().catch(function () { return { ok: false, error: '服务器返回异常' }; }); })
        .then(function (data) {
          if (data && data.ok && data.url) {
            insertImage(editor, data.url);
          } else {
            window.alert((data && data.error) || '上传失败');
          }
        })
        .catch(function () { window.alert('上传失败，请检查网络'); })
        .then(function () {
          button.disabled = false;
          button.innerHTML = original;
          picker.remove();
        });
    });
    document.body.appendChild(picker);
    picker.click();
  }

  function actionCode(editor) {
    var ctx = selectionIn(editor);
    var selected = ctx ? ctx.sel.toString() : '';
    var lang = window.prompt('代码语言（php / js / python / sql / shell…留空为纯文本）：', '');
    var safe = (lang || '').trim().toLowerCase().replace(/[^a-z0-9+#._-]/g, '');
    var pre = document.createElement('pre');
    if (safe !== '') {
      pre.setAttribute('class', 'lang-' + safe);
      pre.setAttribute('data-shortcode', 'code');
      var code = document.createElement('code');
      code.setAttribute('class', 'language-' + safe);
      code.textContent = selected || '在这里写代码';
      pre.appendChild(code);
    } else {
      pre.textContent = selected || '在这里写代码';
    }
    insertNode(editor, pre);
  }

  function actionTable(editor) {
    var rows = window.prompt('表格行数（含表头）：', '3');
    var cols = window.prompt('表格列数：', '3');
    var r = Math.max(1, Math.min(30, parseInt(rows, 10) || 3));
    var c = Math.max(1, Math.min(20, parseInt(cols, 10) || 3));
    var html = '<table class="table table-bordered"><tbody>';
    for (var i = 0; i < r; i += 1) {
      html += '<tr>';
      for (var j = 0; j < c; j += 1) html += i === 0 ? '<th>标题</th>' : '<td>内容</td>';
      html += '</tr>';
    }
    html += '</tbody></table><p><br></p>';
    insertHtml(editor, html);
  }

  /** 短代码块（旧站 till_shortcode_pack 版面组件；插入的是渲染后的 HTML，与 wp 风格短代码等价） */
  function actionShortcode(editor, kind, style) {
    var map = {
      alert: '<section class="alert alert-' + (style || 'info') + '">在这里写提示内容</section><p><br></p>',
      swagbox: '<section class="fancy-bg-container fancy-bg-' + (style || 'purple') + '"><p>在这里写卡片内容</p></section><p><br></p>',
      tabs: '<div class="nav-align-top"><ul class="nav nav-tabs" role="tablist">' +
        '<li class="nav-item"><a class="nav-link active" data-toggle="tab" href="#tab_1_0">标签一</a></li>' +
        '<li class="nav-item"><a class="nav-link" data-toggle="tab" href="#tab_1_1">标签二</a></li></ul>' +
        '<div class="tab-content card"><div class="card-body">' +
        '<div class="tab-pane fade active show" id="tab_1_0">内容一</div>' +
        '<div class="tab-pane fade" id="tab_1_1">内容二</div>' +
        '</div></div></div><p><br></p>',
      card: '<section class="card"><div class="card-header">卡片标题</div><div class="card-body">卡片内容</div></section><p><br></p>',
      columns: '<div class="vc-row" style="display:flex;gap:12px"><div style="flex:1"><p>左栏</p></div><div style="flex:1"><p>右栏</p></div></div><p><br></p>',
      progress: '<div class="progress"><div class="progress-bar" style="width:60%">60%</div></div>',
      separator: '<hr class="vc-separator">',
      copy: '<button type="button" class="btn btn-sm btn-outline-secondary btn-copy" data-copy data-copy-text="要复制的文字">点击复制</button>',
      thread: '<div class="embed-card"><div class="embed-card-info"><a class="card-name" href="/t/1">帖子 #1</a></div></div><p><br></p>'
    };
    insertHtml(editor, map[kind] || '');
  }

  // ---------- 工具栏 ----------

  function closeAllMenus() {
    document.querySelectorAll('.x-editor-menu.open').forEach(function (m) { m.classList.remove('open'); });
  }
  document.addEventListener('click', closeAllMenus);

  function mkButton(html, title, handler) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-outline-secondary btn-sm';
    btn.innerHTML = html;
    btn.title = title;
    btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
    btn.addEventListener('click', function (e) { e.preventDefault(); handler(); });
    return btn;
  }

  function mkDropdown(html, title, items) {
    var wrap = document.createElement('div');
    wrap.className = 'x-editor-dropdown';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-outline-secondary btn-sm dropdown-toggle';
    btn.innerHTML = html;
    btn.title = title;
    var menu = document.createElement('div');
    menu.className = 'x-editor-menu';

    items.forEach(function (item) {
      var a = document.createElement('button');
      a.type = 'button';
      a.className = 'x-editor-menu-item';
      if (item.swatch) {
        a.innerHTML = '<span class="x-editor-swatch" style="background:' + item.swatch + '"></span>' + escapeHtml(item.label);
      } else {
        a.textContent = item.label;
      }
      a.addEventListener('mousedown', function (e) { e.preventDefault(); });
      a.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        menu.classList.remove('open');
        item.action();
      });
      menu.appendChild(a);
    });

    btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      var wasOpen = menu.classList.contains('open');
      closeAllMenus();
      if (!wasOpen) menu.classList.add('open');
    });
    wrap.appendChild(btn);
    wrap.appendChild(menu);
    return wrap;
  }

  function mkGroup() {
    var g = document.createElement('div');
    g.className = 'x-editor-group';
    return g;
  }

  function buildToolbar(editor, variant) {
    var bar = document.createElement('div');
    bar.className = 'x-editor-toolbar';

    // 精简工具栏（data-editor="slim"）：帖子下方回帖框用，只留写回复必需的几项
    if (variant === 'slim') {
      bar.className += ' x-editor-toolbar-slim';
      var s1 = mkGroup();
      s1.appendChild(mkButton('<b>B</b>', '粗体', function () { editor.focus(); document.execCommand('bold'); }));
      s1.appendChild(mkButton('<i>I</i>', '斜体', function () { editor.focus(); document.execCommand('italic'); }));
      s1.appendChild(mkButton('<i class="icon-link"></i>', '链接', function () { actionLink(editor); }));
      s1.appendChild(mkButton('<i class="icon-image"></i>', '上传图片（≤2MB）', function () {
        actionUploadImage(editor, slimUploadBtn);
      }));
      var slimUploadBtn = s1.lastChild;
      s1.appendChild(mkButton('<i class="icon-quote-left"></i>', '引用', function () { actionHeading(editor, 'BLOCKQUOTE'); }));
      s1.appendChild(mkButton('<i class="icon-code"></i>', '代码块', function () { actionCode(editor); }));
      bar.appendChild(s1);
      return bar;
    }

    var g1 = mkGroup();
    g1.appendChild(mkButton('<b>B</b>', '粗体', function () { editor.focus(); document.execCommand('bold'); }));
    g1.appendChild(mkButton('<i>I</i>', '斜体', function () { editor.focus(); document.execCommand('italic'); }));
    g1.appendChild(mkButton('<u>U</u>', '下划线', function () { editor.focus(); document.execCommand('underline'); }));
    g1.appendChild(mkButton('<s>S</s>', '删除线', function () { editor.focus(); document.execCommand('strikeThrough'); }));
    bar.appendChild(g1);

    var g2 = mkGroup();
    g2.appendChild(mkDropdown('<i class="icon-font"></i>', '文字颜色', COLOR_OPTIONS.map(function (pair) {
      return { label: pair[0], swatch: pair[1], action: function () { actionColor(editor, pair[1]); } };
    })));
    g2.appendChild(mkDropdown('字号', '字号', SIZE_OPTIONS.map(function (n) {
      return { label: n + 'px', action: function () { actionSize(editor, n); } };
    })));
    g2.appendChild(mkDropdown('标题', '标题级别', [
      { label: '正文', action: function () { actionHeading(editor, 'P'); } },
      { label: '标题 1', action: function () { actionHeading(editor, 'H1'); } },
      { label: '标题 2', action: function () { actionHeading(editor, 'H2'); } },
      { label: '标题 3', action: function () { actionHeading(editor, 'H3'); } },
      { label: '标题 4', action: function () { actionHeading(editor, 'H4'); } }
    ]));
    bar.appendChild(g2);

    var g3 = mkGroup();
    g3.appendChild(mkButton('<i class="icon-align-left"></i>', '左对齐', function () { actionAlign(editor, 'left'); }));
    g3.appendChild(mkButton('<i class="icon-align-center"></i>', '居中', function () { actionAlign(editor, 'center'); }));
    g3.appendChild(mkButton('<i class="icon-align-right"></i>', '右对齐', function () { actionAlign(editor, 'right'); }));
    bar.appendChild(g3);

    var g4 = mkGroup();
    g4.appendChild(mkButton('<i class="icon-link"></i>', '链接', function () { actionLink(editor); }));
    g4.appendChild(mkButton('<i class="icon-image"></i>', '插入图片地址', function () { actionImage(editor); }));
    g4.appendChild(mkButton('<i class="icon-cloud-upload"></i>', '上传图片（≤2MB）', function () {
      actionUploadImage(editor, uploadBtn);
    }));
    var uploadBtn = g4.lastChild;
    g4.appendChild(mkButton('<i class="icon-list-ul"></i>', '无序列表', function () { editor.focus(); document.execCommand('insertUnorderedList'); }));
    g4.appendChild(mkButton('<i class="icon-list-ol"></i>', '有序列表', function () { editor.focus(); document.execCommand('insertOrderedList'); }));
    g4.appendChild(mkButton('<i class="icon-table"></i>', '表格', function () { actionTable(editor); }));
    g4.appendChild(mkButton('<i class="icon-quote-left"></i>', '引用', function () { actionHeading(editor, 'BLOCKQUOTE'); }));
    g4.appendChild(mkButton('<i class="icon-code"></i>', '代码块', function () { actionCode(editor); }));
    g4.appendChild(mkButton('—', '分割线', function () { insertHtml(editor, '<hr>'); }));
    bar.appendChild(g4);

    var g5 = mkGroup();
    g5.appendChild(mkDropdown('提示框', '提示框（旧站 alert 短代码）', ALERT_OPTIONS.map(function (pair) {
      return { label: pair[0], action: function () { actionShortcode(editor, 'alert', pair[1]); } };
    })));
    g5.appendChild(mkDropdown('美化框', '美化框（旧站 swagbox 短代码）', SWAG_OPTIONS.map(function (pair) {
      return { label: pair[0], action: function () { actionShortcode(editor, 'swagbox', pair[1]); } };
    })));
    g5.appendChild(mkDropdown('版面', '版面组件', [
      { label: '标签页', action: function () { actionShortcode(editor, 'tabs'); } },
      { label: '两栏分栏', action: function () { actionShortcode(editor, 'columns'); } },
      { label: '普通卡片', action: function () { actionShortcode(editor, 'card'); } },
      { label: '进度条', action: function () { actionShortcode(editor, 'progress'); } },
      { label: '分割线', action: function () { actionShortcode(editor, 'separator'); } }
    ]));
    g5.appendChild(mkDropdown('其它', '其它短代码', [
      { label: '一键复制按钮', action: function () { actionShortcode(editor, 'copy'); } },
      { label: '嵌入帖子卡片', action: function () { actionShortcode(editor, 'thread'); } }
    ]));
    bar.appendChild(g5);

    return bar;
  }

  // ---------- 挂载 ----------

  function mount(textarea) {
    if (textarea.getAttribute('data-editor-mounted') === '1') return;

    // data-editor="slim" → 精简工具栏（回帖框）；"1" → 完整工具栏（发帖/编辑）
    var variant = textarea.getAttribute('data-editor') === 'slim' ? 'slim' : 'full';

    var shell = document.createElement('div');
    shell.className = 'x-editor';

    var editor = document.createElement('div');
    editor.className = 'x-editor-body form-control';
    editor.setAttribute('contenteditable', 'true');
    editor.setAttribute('role', 'textbox');
    editor.setAttribute('aria-multiline', 'true');
    editor.setAttribute('data-placeholder', variant === 'slim' ? '写下你的回复…' : '在这里编辑正文…');

    shell.appendChild(buildToolbar(editor, variant));
    shell.appendChild(editor);

    // 原 textarea 隐藏但保留在表单里
    textarea.style.display = 'none';
    textarea.setAttribute('aria-hidden', 'true');
    textarea.parentNode.insertBefore(shell, textarea.nextSibling);

    // 初始内容：编辑已有帖子时是 HTML；新帖为空 → 空段落
    var initial = textarea.value || '';
    editor.innerHTML = initial === '' ? '' : initial;

    function sync() {
      textarea.value = editor.innerHTML;
    }
    editor.addEventListener('input', sync);
    editor.addEventListener('blur', sync);

    // 纯文本内容（去空白）为空时，视为「没写正文」：清掉 textarea，
    // 让表单的 required 生效。空内容会残留的 <p><br></p> / <div><br></div>，
    // 这是一种印章式结构，但不是媒体，不应被当作有内容（AUD-036）。
    function isEmptyContent() {
      var plain = (editor.textContent || '').replace(/\u00a0/g, ' ').trim();
      var hasMedia = editor.querySelector('img,hr,table,iframe,video,audio,pre,blockquote') !== null;
      return plain === '' && !hasMedia;
    }

    var form = textarea.form;
    if (form) {
      // 提交前同步：有内容照常写回；空内容写空串并阻止提交（浏览器 required 提示不总生效，这里兜底）
      form.addEventListener('submit', function (event) {
        if (isEmptyContent()) {
          event.preventDefault();
          textarea.value = '';
          editor.focus();
          window.alert('请填写正文');
          return;
        }
        sync();
      });
      // 聚焦时把残留的空段落清掉，避免占位提示不显示
      editor.addEventListener('focus', function () {
        if (isEmptyContent()) editor.innerHTML = '';
      }, { once: true });
    }

    // 粘贴：只收纯文本（图片提示走「图片」按钮），防止带入外部样式/脚本
    editor.addEventListener('paste', function (event) {
      var items = (event.clipboardData && event.clipboardData.items) || [];
      for (var i = 0; i < items.length; i += 1) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          event.preventDefault();
          window.alert('请先上传图片，再用「图片」按钮插入地址。');
          return;
        }
      }
      event.preventDefault();
      var text = (event.clipboardData && event.clipboardData.getData('text/plain')) || '';
      document.execCommand('insertText', false, text);
    });

    // 编辑态点击链接不跳转
    editor.addEventListener('click', function (event) {
      var a = event.target && event.target.closest ? event.target.closest('a') : null;
      if (a) event.preventDefault();
    });

    textarea.setAttribute('data-editor-mounted', '1');
  }

  function boot() {
    var areas = document.querySelectorAll('textarea[data-editor="1"], textarea[data-editor="slim"]');
    for (var i = 0; i < areas.length; i += 1) mount(areas[i]);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  // 暴露给测试
  window.XiunoEditor = { mount: mount };
})();
